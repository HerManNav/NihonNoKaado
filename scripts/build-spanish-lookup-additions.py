"""Rebuild Spanish lookup additions from pinned lexical and article metadata."""

import argparse
from collections import defaultdict
import gzip
from hashlib import file_digest
import html
import json
from pathlib import Path
import re
import struct
import tarfile
import unicodedata
import xml.etree.ElementTree as ET
import zipfile


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "decks" / "source-data"
JMDICT = "3.6.2+20261102210542"
JMDICT_ALL_SHA256 = "0f22ce9e807edf98c8711fc41006a3330abbccd506e9302d63b2b874b41b9224"
WORDNET_HASHES = {
    "ja": "d5ba581668b86f56cbca3c7d44ffb83d06533d1d024e2cc49444c1f4c0edb8db",
    "es": "cbf8a93a4d4f79703875c1c4388902539ff4830f427a4129f34e84479410f27f",
    "en": "04379e2223898d792d6e1cb51e0fa85aad5ed80215f56ef4dd647a2ed2223047",
}
WIKDICT_HASHES = {
    "ja": "d86bcfab5dc6b4e1caebf5bc85d44015e037b804d24f79aa5924890ea51cfd65",
    "en": "d9ca6c453f286d7458a93465bb5caff5e515610647437467934c308dcc92b083",
    "de": "5d97b5f89fd9521521ac171992f4490de5aa3e3aae5607809aa7ac079ce4b48d",
    "nl": "3ad8df9cd8e82826e0b7913ea2fb8bce097f997200c8c734e36df20bca37c019",
    "fr": "e31e3b91e24aed0e9779170bafbfc1df85e37d98986a5deca24f388847fd2247",
    "es-ja": "f7307562fe6dc02eeccd5779cb90793fb5e839fa8f37c5a28392d385e8a505b8",
}
WIKIPEDIA_DUMP = "jawiki-20261201"
WIKIPEDIA_HASHES = {
    "page": "dc19d15c3fcfd980629c0649ca1d1e9520c90d3ac270b48490a9d757bd2bc964",
    "langlinks": "4f7a0ecebbfdfd38c0639cebdf2bbc55277d6ec425627721805ee2e76657842e",
    "page_props": "0482368aae44d6eb58a26ce8580403cbe6fe6d064f1cc5a0eb5ca24b76e32160",
}
KRDICT_EXPORT = "2.0.0"
KRDICT_ASSETS = {
    "EN": "75e17e6fd19bc6814afba8897cb2f84b8d8669a0f146ccf9d164a3cfa9f71e83",
    "ES": "33f32851b0b762b5c1ceb54d8c1c16333a7efe6e9dbdce8b4605cc77d8295ca9",
    "JA": "176d272ecd8ef4926dc81755c8ed4dd51241ed4004133679187043229268870d",
}
KRDICT_POS = {"Noun": "n", "Verb": "v", "Adjective": "a", "Adverb": "r"}
STARDICT_POS = {"noun": "n", "verb": "v", "adjective": "a", "adverb": "r", "proper noun": "n"}
SPANISH_TERM = re.compile(r"[a-záéíóúüñ][a-záéíóúüñ -]{1,60}", re.I)
JAPANESE_TERM = re.compile(r"[\u3041-\u30fa\u3400-\u9fff々〆ヶー]+")
EUROPEAN_WIKDICT = {"ger": "de", "dut": "nl", "fre": "fr"}
REVIEWED_TERMS = {
    ("2816550", "神経化学", "neurochemistry"): (
        "neuroquímica",
        "https://id.ndl.go.jp/auth/ndlsh/00571043",
        "https://charm-eu.eu/es/transnational-course/neurochemistry/",
    ),
}
EDITORIAL = {
    ("1624720", "cloth"): ["tela para ropa"],
    ("1430650", "mending"): ["arreglo", "reparación"],
    ("2221990", "door"): [],  # The source term refers specifically to a door pivot or hinge.
}
WIKDICT_EDITORIAL = {
    ("1015090", "achilles tendon"): ["tendón de Aquiles", "tendón calcáneo"],
    ("1019870", "anklet"): ["tobillera (joya), pulsera para el tobillo"],
    ("1026280", "wafer"): ["oblea, barquillo"],
    ("1050850", "comic"): ["cómic, historieta, volumen de manga"],
    ("1051560", "collector"): [],  # The unqualified term also occurs in technical contexts.
    ("1060580", "sitar"): ["sitar"],
    ("1063350", "syrup"): ["sirope", "jarabe"],
    ("1071070", "stockholm syndrome"): ["síndrome de Estocolmo"],
    ("1086460", "trampoline"): ["cama elástica", "trampolín elástico"],
    ("1093820", "know how"): ["saber hacer, conocimientos prácticos"],
    ("1110750", "folder"): ["carpeta", "fólder"],
    ("1111150", "french fries"): ["patatas fritas", "papas fritas"],
    ("1119160", "bacon"): ["beicon", "tocino ahumado"],
    ("1122520", "hot dog"): ["perrito caliente", "perro caliente"],
    ("1124520", "bonnet"): ["capó (de un automóvil)", "cofia, gorro"],
    ("1124740", "port wine"): ["vino de Oporto", "oporto"],
    ("1126610", "microwave"): ["microonda (onda electromagnética)"],
    ("1139660", "love hotel"): ["hotel para parejas que ofrece estancias por horas"],
    ("1172990", "momentum"): ["cantidad de movimiento, momento lineal"],
    ("1237960", "bib"): ["babero"],
    ("1260510", "keyhole"): ["ojo de la cerradura"],
    ("1294260", "minimum wage"): ["salario mínimo"],
    ("1295860", "rapeseed"): ["semilla de colza"],
    ("1319760", "lose"): ["perder, dejar pasar, olvidar"],
    ("1321620", "lawnmower"): ["cortacésped", "podadora de césped"],
    ("1343400", "ownership"): ["derecho de propiedad, titularidad"],
    ("1402100", "manor"): ["finca señorial, dominio feudal"],
    ("1412200", "representative"): ["representante", "delegado"],
    ("1452270", "tautology"): ["tautología"],
    ("1474150", "jury"): ["jurado (judicial)"],
    ("1499190", "ball"): ["baile formal, baile de gala"],
    ("1504030", "protractor"): ["transportador de ángulos"],
    ("1580740", "humanity"): ["cultura humana, civilización"],
    ("1655680", "prescription"): ["receta médica"],
    ("1650940", "moped"): ["ciclomotor"],
    ("1662100", "climax"): ["clímax, punto culminante, momento decisivo"],
    ("1664050", "quicksand"): ["arenas movedizas"],
    ("1691150", "pedometer"): ["podómetro", "cuentapasos"],
    ("1700760", "break even point"): ["punto de equilibrio financiero, umbral de rentabilidad"],
    ("1731510", "stowaway"): ["polizón, polizona (viaja a escondidas)"],
    ("1763570", "easement"): ["servidumbre (derecho sobre un inmueble ajeno)"],
    ("1776440", "t junction"): ["cruce en T, intersección en T"],
    ("1785070", "ironworks"): ["planta siderúrgica, fábrica de hierro o acero"],
    ("1815850", "attic"): ["desván", "buhardilla"],
    ("1877590", "root vegetable"): ["hortaliza de raíz"],
    ("1919920", "lavender"): ["lavanda"],
    ("1941800", "shingles"): ["herpes zóster", "culebrilla"],
    ("1950260", "rainforest"): ["selva lluviosa", "pluviselva"],
    ("1952560", "premolar"): ["diente premolar", "bicúspide"],
    ("1967030", "panama hat"): ["sombrero panamá", "sombrero de paja toquilla"],
    ("1964050", "corkscrew"): ["sacacorchos"],
    ("1972930", "permafrost"): ["permafrost", "suelo permanentemente helado"],
    ("1982770", "slum"): ["barrio marginal", "barrio bajo"],
    ("1987410", "triage"): ["triaje, clasificación por prioridad asistencial"],
    ("1988570", "lyme disease"): ["enfermedad de Lyme"],
    ("2003540", "basil"): ["albahaca"],
    ("2034210", "flamingo"): ["flamenco (ave)"],
    ("2063180", "pomade"): ["pomada para el cabello, brillantina"],
    ("2067590", "dear"): ["adorable, entrañable"],
    ("2074530", "venn diagram"): ["diagrama de Venn"],
    ("2088180", "english"): ["inglés (idioma)"],
    ("2124610", "rna virus"): ["virus de ARN"],
    ("2192990", "cheerleading"): ["animación deportiva con coreografías y acrobacias"],
    ("2237800", "gender identity disorder"): ["trastorno de identidad de género"],
    ("2250000", "dimmer"): ["regulador de intensidad luminosa"],
    ("2253510", "tic tac toe"): ["tres en raya", "juego del gato"],
    ("2258320", "prussian blue"): ["azul de Prusia"],
    ("2267280", "scot"): ["escocés, escocesa (persona de Escocia)"],
    ("2460740", "klein bottle"): ["botella de Klein"],
    ("2534930", "basil"): ["albahaca (nombre italiano de la planta)"],
    ("2595300", "attention deficit hyperactivity disorder"): ["trastorno por déficit de atención e hiperactividad (TDAH)"],
    ("2687900", "neuroscience"): ["neurociencia"],
    ("2778110", "beer belly"): ["barriga cervecera"],
    ("2778240", "schadenfreude"): ["alegría por la desgracia ajena"],
    ("2831673", "blitzkrieg"): ["guerra relámpago"],
    ("2835978", "gangue"): ["ganga (material sin valor que acompaña al mineral)"],
    ("2846023", "pocket watch"): ["reloj de bolsillo"],
    ("2850953", "dane"): ["danés, danesa (persona de Dinamarca)"],
    ("2863271", "leaf"): ["hoja"],
    ("2872842", "glottal stop"): ["oclusiva glotal, golpe de glotis"],
}
WIKIPEDIA_EDITORIAL = {
    ("1241820", "myalgia"): "dolor muscular, mialgia",
    ("1287190", "national library"): "biblioteca nacional",
    ("1359950", "labial consonant"): "consonante labial, sonido labial",
    ("1363610", "vacuum tube"): "tubo de vacío, válvula termoiónica",
    ("1551860", "legislature"): "órgano legislativo, poder legislativo",
    ("1552530", "drift ice"): "hielo a la deriva, banquisa a la deriva",
    ("1674910", "institute of technology"): "universidad tecnológica, instituto de tecnología",
    ("1839760", "saline water"): "solución salina, agua con sal",
    ("1844320", "landscape painting"): "pintura de paisaje, paisajismo",
    ("1976250", "regression analysis"): "análisis de regresión",
    ("2429020", "jack in the box"): "caja sorpresa (juguete con resorte)",
    ("2477070", "drinking fountain"): "fuente de agua potable, bebedero",
    ("2629430", "terrycloth"): "tejido de rizo, tela de toalla",
    ("2639890", "adposition"): "adposición (por ejemplo, preposición o posposición)",
    ("2838718", "minority group"): "minoría social, grupo social minoritario",
    ("2848413", "lifebuoy"): "aro salvavidas, flotador de salvamento",
    ("2860694", "source criticism"): "crítica de fuentes históricas",
    ("1195290", "cart"): "carro, carreta",
    ("1201580", "seagrass"): "pasto marino, fanerógama marina",
    ("1209610", "debris"): "escombros, cascotes",
    ("1233220", "fish"): "peces (grupo animal)",
    ("1286250", "member of parliament"): "parlamentario, miembro del parlamento",
    ("1288160", "éminence grise"): "persona que mueve los hilos, eminencia gris",
    ("1327590", "modus operandi"): "modo de actuar, modus operandi",
    ("1350680", "shumai"): "shumai (empanadilla rellena al vapor)",
    ("1373890", "circumnavigation"): "vuelta al mundo, circunnavegación",
    ("1391860", "line segment"): "segmento de recta",
    ("1411180", "safe deposit box"): "caja de seguridad bancaria",
    ("1486290", "glabella"): "entrecejo, glabela",
    ("1489020", "rock candy"): "azúcar cande, azúcar cristalizado",
    ("1489290", "bleach"): "blanqueador, agente blanqueante",
    ("1513560", "probation"): "libertad vigilada, supervisión en libertad",
    ("1514630", "subsidy"): "subvención, subsidio",
    ("1523310", "home run"): "jonrón, cuadrangular",
    ("1535380", "fried egg"): "huevo frito, huevo estrellado",
    ("1549410", "indigo"): "añil, color índigo",
    ("1594210", "irritation"): "carácter irritante, capacidad de irritar",
    ("1635070", "geothermal energy"): "calor geotérmico, calor interno de la Tierra",
    ("1639620", "sprayer"): "pulverizador, atomizador",
    ("1657780", "most valuable player"): "jugador más valioso, mejor jugador",
    ("1670050", "blood test"): "análisis de sangre, examen de sangre",
    ("1701360", "chopstick rest"): "soporte para palillos",
    ("1813890", "millet"): "cereales menores, como el mijo",
    ("1839580", "food chain"): "cadena alimentaria, cadena trófica",
    ("1882570", "air freshener"): "desodorizante, eliminador de olores",
    ("1889110", "profession"): "profesión especializada, puesto especializado",
    ("1936520", "lion dance"): "danza del león",
    ("1997990", "mass murder"): "asesinato en masa",
    ("2158020", "fabric softener"): "suavizante para ropa",
    ("2169010", "periodic table"): "tabla periódica de los elementos",
    ("2188700", "bicycle pump"): "bomba de aire, inflador",
    ("2413240", "cover letter"): "carta de acompañamiento, carta de envío",
    ("2580750", "ice pack"): "acumulador de frío, bolsa refrigerante",
    ("2593030", "self pity"): "autocompasión, lástima de uno mismo",
    ("2597210", "ankle"): "articulación del tobillo",
    ("2610080", "peer pressure"): "presión de grupo, presión de los pares",
    ("2623130", "property tax"): "impuesto sobre bienes inmuebles y otros activos fijos",
    ("2629880", "cheek pouch"): "abazón, bolsa de la mejilla",
    ("2847386", "reseller"): "revendedor, persona que revende con sobreprecio",
    ("2852710", "imprisonment"): "pena de prisión, pena privativa de libertad",
}


def verify(path, expected):
    with path.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"Unexpected revision of {path.name}")


def lexical_key(text):
    normalized = unicodedata.normalize("NFKC", text).casefold().replace("_", " ").replace("-", " ")
    return " ".join(normalized.split()).removeprefix("to ")


def kana_key(text):
    return "".join(chr(ord(c) - 0x60) if "\u30a1" <= c <= "\u30f6" else c for c in unicodedata.normalize("NFKC", text))


def wordnet(directory, language):
    path = directory / f"omw-{language}-1.4.tar.xz"
    verify(path, WORDNET_HASHES[language])
    prefix = f"omw-{language}"
    forms = defaultdict(set)
    with tarfile.open(path, "r:xz") as archive:
        notice = archive.extractfile(f"{prefix}/LICENSE").read().decode("utf-8").strip()
        xml = archive.extractfile(f"{prefix}/{prefix}.xml")
        for _, element in ET.iterparse(xml, events=("end",)):
            if element.tag == "LexicalEntry":
                lemma = element.find("Lemma").get("writtenForm")
                for sense in element.findall("Sense"):
                    forms[sense.get("synset").removeprefix(prefix + "-")].add(lemma)
            if element.tag in {"LexicalEntry", "Synset"}:
                element.clear()
    return forms, notice


def wikdict(directory, language):
    reverse = language == "es-ja"
    pair = language if reverse else f"{language}-es"
    path = directory / f"wikdict-{pair}.zip"
    verify(path, WIKDICT_HASHES[language])
    prefix = f"wikdict-{pair}/stardict"
    translations = defaultdict(set)
    with zipfile.ZipFile(path) as archive:
        index = archive.read(prefix + ".idx")
        data = archive.read(prefix + ".dict")
    offset = 0
    while offset < len(index):
        end = index.index(0, offset)
        head = lexical_key(index[offset:end].decode())
        start, length = struct.unpack_from(">II", index, end + 1)
        offset = end + 9
        markup = data[start:start + length].decode()
        grammar = re.search(r'<font class="grammar"[^>]*>([^<>]+)</font>', markup)
        if not grammar:
            continue
        category = grammar[1] if language in {"ja", "en"} else grammar[1].split(",", 1)[0]
        pos = STARDICT_POS.get(category)
        if not pos:
            continue
        leaves = [html.unescape(term).strip() for term in re.findall(r"<div>([^<>]+)</div>", markup)]
        if reverse:
            if SPANISH_TERM.fullmatch(head):
                for leaf in leaves:
                    if JAPANESE_TERM.fullmatch(leaf):
                        translations[lexical_key(leaf), pos].add(head)
        else:
            translations[head, pos].update(lexical_key(term) for term in leaves)
    return translations


def read_jmdict(path):
    with tarfile.open(path, "r:gz") as archive:
        member = next(item for item in archive if item.isfile() and item.name.endswith(".json"))
        return json.load(archive.extractfile(member))["words"]


def jmdict(language):
    return read_jmdict(SOURCE / f"jmdict-{language}-{JMDICT}.json.tgz")


def sense_pos(tag):
    if tag in {"n", "n-adv", "n-pr", "n-t", "n-suf", "n-pref"}:
        return "n"
    if tag in {"adv", "adv-to"}:
        return "r"
    if tag.startswith("v") and tag not in {"vi", "vt", "vz"}:
        return "v"
    if tag.startswith("adj-"):
        return "a"
    return None


def allowed(terms, value):
    return "*" in terms or value in terms


def wikdict_gloss_evidence(routes, pos, translations):
    evidence = defaultdict(dict)
    for language, terms in routes.items():
        for term in sorted(set(terms)):
            for gloss in translations[language].get((lexical_key(term), pos), ()):
                if SPANISH_TERM.fullmatch(gloss):
                    evidence[gloss].setdefault(language, []).append(term)
    return evidence


def cross_dictionary_glosses(english, spelling, pos, translations, other_terms):
    evidence = wikdict_gloss_evidence({"en": [english], **other_terms, "ja": spelling, "es-ja": spelling},
                                     pos, translations)

    # Exact English wording must agree with either a Japanese/Spanish attestation
    # or both additional European-language routes. Keep evidence for every gloss.
    def corroborated(sources):
        return "en" in sources and (bool(sources.keys() & {"ja", "es-ja"}) or len(sources) >= 3)

    return sorted(((gloss, sources) for gloss, sources in evidence.items() if corroborated(sources)),
                  key=lambda item: (-len(item[1]), len(item[0]), item[0]))


def reviewed_lookup_readings():
    editorial = json.loads((ROOT / "scripts" / "spanish-lookup-editorial.json").read_bytes())
    learner = json.loads((SOURCE / "tkg-entries-index-32c267cb.json").read_bytes())["entries"]
    reviewed_ids = {row["source"] for group in editorial.values()
                    for row in (group if isinstance(group, list) else [group])}
    return {kana_key(entry["reading"]) for entry in learner if entry["id"] in reviewed_ids}


def cross_dictionary_additions(archive, published, translations):
    verify(archive, JMDICT_ALL_SHA256)
    review_rows = json.loads((ROOT / "scripts" / "spanish-lookup-wikdict-reviewed.json").read_bytes())
    reviews = {(entry, kana, english): (spellings, aliases, attested, gloss)
               for entry, kana, spellings, english, aliases, attested, gloss in review_rows}
    if len(reviews) != len(review_rows):
        raise ValueError("Duplicate reviewed WikDict lookup sense")
    applied_reviews = set()
    words = read_jmdict(archive)
    direct_owners = {form: set() for forms, aliases, _, _ in reviews.values() if not aliases for form in forms}
    for word in words:
        for form in word["kanji"]:
            if form["text"] in direct_owners:
                direct_owners[form["text"]].add(word["id"])
    for word in words:
        for reading in word["kana"]:
            kana = reading["text"]
            if kana_key(kana) in published:
                continue
            kanji = [form for form in word["kanji"] if allowed(reading["appliesToKanji"], form["text"])]
            spellings = [form["text"] for form in kanji] or [kana]
            eligible = [(sense, {part for tag in sense["partOfSpeech"] if (part := sense_pos(tag))})
                        for sense in word["sense"] if allowed(sense["appliesToKana"], kana)
                        and any(allowed(sense["appliesToKanji"], form) for form in spellings)]
            translated = []
            for sense, tags in eligible:
                english = [gloss["text"] for gloss in sense["gloss"] if gloss["lang"] == "eng"]
                if not english or set(sense["misc"]) - {"uk"} or "n-pr" in sense["partOfSpeech"]:
                    continue
                permitted = [form for form in spellings if allowed(sense["appliesToKanji"], form)]
                terminology = REVIEWED_TERMS.get((word["id"], permitted[0], english[0])) if len(permitted) == 1 else None
                supporting_aliases = None
                direct_spelling = None
                if terminology is not None:
                    supported = []
                    review = [terminology[0]]
                else:
                    if len(tags) != 1:
                        continue
                    pos, = tags
                    key = (word["id"], kana, english[0])
                    reviewer = reviews.get(key)
                    if reviewer and not reviewer[1]:
                        forms, _, _, _ = reviewer
                        if len(forms) != 1 or forms[0] not in permitted or direct_owners[forms[0]] != {word["id"]} or (
                                sum(allowed(other["appliesToKanji"], forms[0]) and
                                    any(gloss["lang"] == "eng" for gloss in other["gloss"]) for other, _ in eligible) != 1):
                            raise ValueError(f"Stale reviewed WikDict spelling: {key}")
                        direct_spelling = forms[0]
                        permitted = [direct_spelling]
                    comparable = [other for other, other_tags in eligible if other_tags == tags
                                  and any(allowed(other["appliesToKanji"], form) for form in permitted)]
                    other_terms = defaultdict(list)
                    # JMdict stores each language in separate sense records. Use other
                    # languages only when this reading, spelling and POS have one English sense.
                    unique_english = sum(any(g["lang"] == "eng" for g in other["gloss"]) for other in comparable) == 1
                    if unique_english:
                        for other in comparable:
                            for gloss in other["gloss"]:
                                if gloss["lang"] in EUROPEAN_WIKDICT:
                                    other_terms[EUROPEAN_WIKDICT[gloss["lang"]]].append(gloss["text"])
                    supported = cross_dictionary_glosses(english[0], permitted, pos, translations, other_terms)
                    if reviewer:
                        approved_forms, aliases, attested, localized = reviewer
                        if permitted != approved_forms or not unique_english or sense["dialect"] or (
                                set(aliases) - set(english[1:])):
                            raise ValueError(f"Stale reviewed WikDict lookup sense: {key}")
                        corroboration = defaultdict(set)
                        if direct_spelling:
                            routes = {"ja": permitted, "es-ja": permitted, **other_terms}
                            sources = wikdict_gloss_evidence(routes, pos, translations).get(attested, {})
                            japanese_routes = sources.keys() & {"ja", "es-ja"}
                            european_routes = sources.keys() & set(EUROPEAN_WIKDICT.values())
                            if len(japanese_routes) == 2 or (japanese_routes and len(european_routes) >= 2):
                                corroboration.update(sources)
                        else:
                            for alias in aliases:
                                matches = dict(cross_dictionary_glosses(alias, permitted, pos, translations, other_terms))
                                for language, terms in matches.get(attested, {}).items():
                                    corroboration[language].update(terms)
                        if not corroboration:
                            raise ValueError(f"Missing WikDict corroboration for {key}: {attested}")
                        supported = [(attested, {language: sorted(terms) for language, terms in corroboration.items()})]
                        supporting_aliases = sorted(corroboration.get("en", ()))
                        review = [localized]
                        applied_reviews.add(key)
                    elif not supported:
                        continue
                    else:
                        review = WIKDICT_EDITORIAL.get((word["id"], lexical_key(english[0])))
                glosses = review if review is not None else [gloss for gloss, _ in supported[:2]]
                if glosses:
                    translated.append({
                        "partOfSpeech": [tag for tag in sense["partOfSpeech"] if sense_pos(tag) in tags],
                        "appliesToKanji": permitted if direct_spelling else sense["appliesToKanji"],
                        "gloss": [{"lang": "spa", "text": gloss} for gloss in glosses],
                        "evidence": {"english": english[0], "spellings": permitted, "matches": dict(supported),
                                     **({"editorial": True} if review is not None else {}),
                                     **({"supportingEnglishAliases": supporting_aliases} if supporting_aliases else {}),
                                     **({"directWikdictSpelling": direct_spelling} if direct_spelling else {}),
                                     **({"terminologySources": list(terminology[1:])} if terminology is not None else {})},
                    })
            if translated:
                yield {"id": word["id"], "kana": [reading], "kanji": kanji, "sense": translated}
    if missed_reviews := reviews.keys() - applied_reviews:
        raise ValueError(f"Unmatched reviewed WikDict lookup senses: {sorted(missed_reviews)}")


SQL_TITLE = rb"'((?:[^'\\]|\\.)*)'"
ARTICLE_ROW = re.compile(rb"^\((\d+),0," + SQL_TITLE + rb",0,")
DISAMBIGUATION_ROW = re.compile(rb"^\((\d+),'disambiguation',")
LANGUAGE_LINK_ROW = re.compile(rb"^\((\d+),'(en|es|de|nl|fr)'," + SQL_TITLE + rb"\)[,;]")


def wikipedia_rows(directory, table):
    path = directory / f"{WIKIPEDIA_DUMP}-{table}.sql.gz"
    verify(path, WIKIPEDIA_HASHES[table])
    with gzip.open(path, "rb") as dump:
        yield from (row for row in dump if row.startswith(b"("))


def wikipedia_title(raw):
    return re.sub(rb"\\(['\"\\])", rb"\1", raw).decode().replace("_", " ")


def wikipedia_links(directory, spellings):
    japanese = {}
    for row in wikipedia_rows(directory, "page"):
        if match := ARTICLE_ROW.match(row):
            title = wikipedia_title(match[2])
            if title in spellings:
                japanese[match[1]] = title
    for row in wikipedia_rows(directory, "page_props"):
        if match := DISAMBIGUATION_ROW.match(row):
            japanese.pop(match[1], None)
    links = defaultdict(dict)
    for row in wikipedia_rows(directory, "langlinks"):
        if (match := LANGUAGE_LINK_ROW.match(row)) and match[1] in japanese:
            links[match[1]][match[2].decode()] = wikipedia_title(match[3])
    return {japanese[page]: (int(page), targets) for page, targets in links.items() if {"en", "es"} <= targets.keys()}


def wikipedia_nouns(words, published):
    by_spelling = defaultdict(list)
    for word in words:
        for reading in word["kana"]:
            kana = reading["text"]
            if kana_key(kana) in published:
                continue
            for sense in word["sense"]:
                tags = set(sense["partOfSpeech"])
                if ("n" not in tags or tags - {"n", "adj-no"} or set(sense["misc"]) - {"uk"}
                        or not allowed(sense["appliesToKana"], kana)):
                    continue
                english = {lexical_key(gloss["text"]): gloss["text"] for gloss in sense["gloss"] if gloss["lang"] == "eng"}
                for form in word["kanji"]:
                    spelling = form["text"]
                    if allowed(reading["appliesToKanji"], spelling) and allowed(sense["appliesToKanji"], spelling):
                        by_spelling[spelling].append((word["id"], reading, form, sense["partOfSpeech"], english))
    return by_spelling


def corroborating_titles(senses, targets, tags, spelling, reading):
    corroborated = {}
    for sense in senses:
        if (set(sense["partOfSpeech"]) != set(tags) or not allowed(sense["appliesToKana"], reading["text"])
                or not allowed(sense["appliesToKanji"], spelling)):
            continue
        for gloss in sense["gloss"]:
            language = EUROPEAN_WIKDICT.get(gloss["lang"])
            if language in targets and lexical_key(gloss["text"]) == lexical_key(targets[language]):
                corroborated[language] = targets[language]
    return corroborated


def wikipedia_additions(directory, multilingual_archive, published, translations):
    nouns = wikipedia_nouns(jmdict("eng"), published)
    links = wikipedia_links(directory, nouns.keys())
    linked_ids = {word_id for spelling in links for word_id, *_ in nouns[spelling]}
    multilingual = {word["id"]: word["sense"] for word in read_jmdict(multilingual_archive) if word["id"] in linked_ids}
    entries = {}
    for spelling, (page_id, targets) in sorted(links.items()):
        english, spanish = targets["en"], targets["es"]
        if not SPANISH_TERM.fullmatch(spanish):
            continue
        lookup_terms = {"en": english, "ja": spelling, "es-ja": spelling}
        key = lexical_key(spanish)
        matches = {language: [term] for language, term in lookup_terms.items()
                   if key in translations[language].get((lexical_key(term), "n"), ())}
        european = {} if matches else {language: targets[language] for language in EUROPEAN_WIKDICT.values()
                                       if language in targets and key in translations[language].get((lexical_key(targets[language]), "n"), ())}
        if not matches and not european:
            continue
        for entry_id, reading, form, tags, glosses in nouns[spelling]:
            if lexical_key(english) not in glosses:
                continue
            official = {}
            if european:
                official = corroborating_titles(multilingual.get(entry_id, ()), european, tags, spelling, reading)
                if len(european) < 2 and not official:
                    continue
            gloss = WIKIPEDIA_EDITORIAL.get((entry_id, lexical_key(english)), spanish)
            entry = entries.setdefault((entry_id, reading["text"]),
                                       {"id": entry_id, "kana": [reading], "kanji": [], "sense": []})
            if form not in entry["kanji"]:
                entry["kanji"].append(form)
            sense = {
                "partOfSpeech": tags,
                "appliesToKanji": [spelling],
                "gloss": [{"lang": "spa", "text": gloss}],
                "evidence": {"english": glosses[lexical_key(english)], "spellings": [spelling],
                             "matches": {spanish: matches or {language: [term] for language, term in european.items()}},
                             "wikipedia": {"pageId": page_id, "english": english, "spanish": spanish,
                                           **({"otherJmdictTitles": official} if official else {})},
                             **({"editorial": True} if gloss != spanish else {})},
            }
            if sense not in entry["sense"]:
                entry["sense"].append(sense)
    yield from entries.values()


def matching_wordnet_synset(english, tags, spellings, spelling_synsets, english_synonyms):
    candidates = []
    for synset in {item for spelling in spellings for item in spelling_synsets[spelling]}:
        pos = "a" if synset.endswith("-s") else synset[-1]
        overlap = set(english) & english_synonyms[synset]
        if pos in tags and english[0] in overlap:
            candidates.append((len(overlap), synset, pos, overlap))
    candidates.sort(reverse=True)
    if not candidates or (len(candidates) > 1 and candidates[0][0] == candidates[1][0]):
        return None
    return candidates[0]


def reviewed_wordnet_additions(published, spelling_synsets, english_synonyms):
    path = ROOT / "scripts" / "spanish-wordnet-reviewed.json"
    reviews = json.loads(path.read_bytes())
    approved = {(row["entryId"], row["english"]): row for row in reviews}
    if len(approved) != len(reviews):
        raise ValueError(f"Duplicate reviewed senses in {path.name}")
    reviewed_ids = {row["entryId"] for row in reviews}
    seen = set()
    for word in jmdict("eng"):
        if word["id"] not in reviewed_ids:
            continue
        for reading in word["kana"]:
            kana = reading["text"]
            if kana_key(kana) in published:
                continue
            kanji = [form for form in word["kanji"] if allowed(reading["appliesToKanji"], form["text"])]
            translated = []
            for index, sense in enumerate(word["sense"]):
                if (set(sense["misc"]) - {"uk"} or sense["dialect"] or not allowed(sense["appliesToKana"], kana)):
                    continue
                english = [lexical_key(gloss["text"]) for gloss in sense["gloss"] if gloss["lang"] == "eng"]
                if not english or (key := (word["id"], english[0])) not in approved:
                    continue
                review = approved[key]
                spellings = [form["text"] for form in kanji if allowed(sense["appliesToKanji"], form["text"])]
                tags = {sense_pos(tag) for tag in sense["partOfSpeech"]}
                linked = matching_wordnet_synset(english, tags, spellings, spelling_synsets, english_synonyms)
                if not linked or linked[0] < 2 or linked[1] != review["synset"]:
                    continue
                _, synset, pos, overlap = linked
                translated.append({
                    "partOfSpeech": [tag for tag in sense["partOfSpeech"] if sense_pos(tag) == pos],
                    "appliesToKanji": sense["appliesToKanji"],
                    "gloss": [{"lang": "spa", "text": review["spanish"]}],
                    "evidence": [index, synset, sorted(overlap)],
                    "reviewedGloss": True,
                })
                seen.add(key)
            if translated:
                yield {"id": word["id"], "kana": [reading], "kanji": kanji, "sense": translated}
    if missing := approved.keys() - seen:
        raise ValueError(f"Unmatched reviewed Spanish WordNet senses: {sorted(missing)}")


def reviewed_english_wordnet_additions(published, english_synonyms, spanish_synonyms, english_wikdict):
    path = ROOT / "scripts" / "spanish-wordnet-english-reviewed.json"
    reviews = json.loads(path.read_bytes())
    approved = {(entry, kana, gloss): (spellings, synset, attested, spanish, index[0] if index else None)
                for entry, kana, spellings, gloss, synset, attested, spanish, *index in reviews}
    if len(approved) != len(reviews):
        raise ValueError(f"Duplicate reviewed senses in {path.name}")
    reviewed_ids = {row[0] for row in reviews}
    english_synsets = defaultdict(set)
    for synset, synonyms in english_synonyms.items():
        pos = "a" if synset.endswith("-s") else synset[-1]
        for synonym in synonyms:
            english_synsets[synonym, pos].add(synset)

    seen = set()
    for word in jmdict("eng"):
        if word["id"] not in reviewed_ids:
            continue
        for reading in word["kana"]:
            kana = reading["text"]
            if kana_key(kana) in published:
                continue
            kanji = [form for form in word["kanji"] if allowed(reading["appliesToKanji"], form["text"])]
            forms = [form["text"] for form in kanji] or [kana]
            translated = []
            for index, sense in enumerate(word["sense"]):
                english = [gloss["text"] for gloss in sense["gloss"] if gloss["lang"] == "eng"]
                if not english or (key := (word["id"], kana, english[0])) not in approved:
                    continue
                spellings, synset, attested, spanish, source_index = approved[key]
                if source_index is not None and index != source_index:
                    continue
                if key in seen:
                    raise ValueError(f"Reviewed Spanish English WordNet gloss needs a sense index: {key}")
                parts = {pos for tag in sense["partOfSpeech"] if (pos := sense_pos(tag))}
                if (set(sense["misc"]) - {"uk"} or sense["dialect"] or "n-pr" in sense["partOfSpeech"]
                        or not allowed(sense["appliesToKana"], kana) or len(parts) != 1
                        or spellings != [form for form in forms if allowed(sense["appliesToKanji"], form)]):
                    raise ValueError(f"Stale reviewed Spanish English WordNet sense: {key}")
                pos, = parts
                if english_synsets[lexical_key(english[0]), pos] != {synset}:
                    raise ValueError(f"Ambiguous English WordNet gloss: {key}")
                synonyms = []
                for term in english:
                    synsets = english_synsets[lexical_key(term), pos]
                    if len(synsets) == 1 and synset not in synsets:
                        raise ValueError(f"Conflicting English WordNet synonym: {key}, {term}")
                    if synset in synsets:
                        synonyms.append(term)
                support = sorted({term for term in synonyms
                                  if attested in english_wikdict.get((lexical_key(term), pos), ())})
                if not support or lexical_key(attested) not in {
                        lexical_key(term) for term in spanish_synonyms.get(synset, ())}:
                    raise ValueError(f"Missing WordNet and WikDict corroboration for {key}: {attested}")
                translated.append({
                    "partOfSpeech": [tag for tag in sense["partOfSpeech"] if sense_pos(tag) == pos],
                    "appliesToKanji": sense["appliesToKanji"],
                    "gloss": [{"lang": "spa", "text": spanish}],
                    "evidence": [index, synset, sorted({lexical_key(term) for term in synonyms})],
                    "englishWordnetReview": {"english": english[0], "spellings": spellings,
                                             "wikdictSpanish": attested, "wikdictEnglish": support},
                })
                seen.add(key)
            if translated:
                yield {"id": word["id"], "kana": [reading], "kanji": kanji, "sense": translated}
    if missing := approved.keys() - seen:
        raise ValueError(f"Unmatched reviewed Spanish English WordNet senses: {sorted(missing)}")


def krdict_entries(directory, language, reviewed_ids):
    filename = f"KO-{language}.KRDICT.-.no.examples.261203.zip"
    path = directory / filename
    verify(path, KRDICT_ASSETS[language])

    def node_class(node):
        return node.get("data", {}).get("class") if isinstance(node, dict) else None

    entries = {}
    with zipfile.ZipFile(path) as archive:
        for name in archive.namelist():
            if not re.fullmatch(r"term_bank_\d+\.json", name):
                continue
            for row in json.loads(archive.read(name)):
                if row[6] not in reviewed_ids:
                    continue
                glossary = row[5][0]
                if not isinstance(glossary, dict) or node_class(glossary.get("content")) != "entry":
                    continue
                fields = {node_class(node): node for node in glossary["content"]["content"]}
                if "head" not in fields:
                    continue
                senses = fields["senses"]["content"] if "senses" in fields else [fields["sense"]]
                lemmas = []
                for sense in senses:
                    nodes = sense["content"]
                    lemma = next((node["content"] for node in nodes if node_class(node) == "lemma"), None) \
                        if isinstance(nodes, list) else None
                    lemmas.append(lemma if isinstance(lemma, str) else None)
                entry = (fields["head"], row[2], lemmas)
                if row[6] in entries and entries[row[6]] != entry:
                    raise ValueError(f"Ambiguous KRDICT {language} entry {row[6]}")
                entries[row[6]] = entry
    if missing := reviewed_ids - entries.keys():
        raise ValueError(f"Missing KRDICT {language} entries: {sorted(missing)}")
    return entries


def krdict_japanese_forms(lemma):
    for form in re.split(r"[。；]", lemma):
        form = form.strip()
        if match := re.fullmatch(r"([\u3041-\u30faー]+)【([\u3041-\u30fa\u3400-\u9fff々ー]+)】", form):
            yield match[2], kana_key(match[1])
        elif re.fullmatch(r"[\u3041-\u30faー]+", form):
            yield form, kana_key(form)


def reviewed_krdict_additions(directory, published):
    path = ROOT / "scripts" / "spanish-lookup-krdict-reviewed.json"
    reviews = json.loads(path.read_bytes())
    identities = {(row[0], row[2]) for row in reviews}
    if len(identities) != len(reviews) or len({kana_key(row[2]) for row in reviews}) != len(reviews):
        raise ValueError(f"Duplicate reviewed reading in {path.name}")
    ids = {row[0] for row in reviews}
    entries = {word["id"]: word for word in jmdict("eng") if word["id"] in ids}
    krdict_ids = {row[5] for row in reviews}
    en, es, ja = (krdict_entries(directory, lang, krdict_ids) for lang in ("EN", "ES", "JA"))
    for word_id, sense_idx, kana, spelling, english, krdict_id, sense_number, attested, spanish in reviews:
        key = (word_id, kana, spelling, krdict_id, sense_number)
        if kana_key(kana) in published:
            raise ValueError(f"Reviewed KRDICT reading already exists in Spanish: {key}")
        word = entries[word_id]
        reading = next(item for item in word["kana"] if item["text"] == kana)
        kanji = [form for form in word["kanji"] if allowed(reading["appliesToKanji"], form["text"])]
        sense = word["sense"][sense_idx]
        parts = {pos for tag in sense["partOfSpeech"] if (pos := sense_pos(tag))}
        source_head, source_pos, source_english = en[krdict_id]
        spanish_head, _, source_spanish = es[krdict_id]
        japanese_head, _, source_japanese = ja[krdict_id]
        if (source_head != spanish_head or source_head != japanese_head
                or not len(source_english) == len(source_spanish) == len(source_japanese)
                or not 1 <= sense_number <= len(source_english)
                or parts != {KRDICT_POS.get(source_pos)}):
            raise ValueError(f"KRDICT language entries do not align: {key}")

        i = sense_number - 1
        if ((spelling, kana_key(kana)) not in set(krdict_japanese_forms(source_japanese[i] or ""))
                or english not in {lexical_key(term) for term in re.split(r"[,;]", source_english[i] or "")}
                or attested not in {term.strip() for term in re.split(r"[,;]", source_spanish[i] or "")}):
            raise ValueError(f"Stale reviewed KRDICT alignment: {key}")
        written = {form["text"] for form in kanji}
        applicable_senses = []
        for index, variant in enumerate(word["sense"]):
            if (not allowed(variant["appliesToKana"], kana)
                    or not allowed(variant["appliesToKanji"], spelling)
                    or set(variant["misc"]) - {"uk"} or variant["dialect"] or "n-pr" in variant["partOfSpeech"]):
                continue
            if spelling not in written and not (spelling == kana and (not written or "uk" in variant["misc"])):
                continue
            if english in {lexical_key(gloss["text"]) for gloss in variant["gloss"] if gloss["lang"] == "eng"}:
                applicable_senses.append(index)
        if applicable_senses != [sense_idx] or not SPANISH_TERM.fullmatch(attested) or not spanish.strip():
            raise ValueError(f"Unmatched or ambiguous reviewed JMdict sense: {key}")
        yield {"id": word_id, "kana": [reading], "kanji": kanji, "sense": [{
            "partOfSpeech": sense["partOfSpeech"],
            "appliesToKanji": sense["appliesToKanji"],
            "gloss": [{"lang": "spa", "text": spanish}],
            "krdictReview": {"entry": krdict_id, "sense": sense_number, "jmdictSense": sense_idx,
                             "japanese": spelling, "english": english, "spanish": attested},
        }]}


def reviewed_jawiktionary_additions(published, archive):
    ledger = json.loads((ROOT / "scripts" / "spanish-lookup-jawiktionary-reviewed.json").read_bytes())
    reviews = ledger["entries"]
    needed = {review["id"] for review in reviews}
    entries = {word["id"]: word for word in jmdict("eng") if word["id"] in needed}
    if archive:
        verify(archive, ledger["source"]["archiveSha256"])
        needed_senses = {review["wiktionary"]["sense"] for review in reviews}
        witnesses = {}
        with archive.open(encoding="utf-8") as stream:
            for line in stream:
                row = json.loads(line)
                if row.get("lang_code") != "es":
                    continue
                for sense in row.get("senses", ()):
                    if sense.get("id") in needed_senses:
                        pieces = {piece.strip() for gloss in sense.get("glosses", ())
                                  for piece in re.split(r"[、。；,;]", gloss)}
                        witnesses[sense["id"]] = (row["word"], row["pos"], pieces)
    seen = set()
    parts = {"noun": "n", "verb": "v", "adj": "a", "adv": "r"}
    for review in reviews:
        entry_id, kana, spelling = review["id"], review["kana"], review["spelling"]
        reading_key = kana_key(kana)
        if reading_key in published or reading_key in seen:
            raise ValueError(f"Wiktionary review overlaps a published reading: {entry_id} {kana}")
        source = review["wiktionary"]
        if archive:
            witness = witnesses.get(source["sense"])
            if not witness or witness[:2] != (source["term"], source["pos"]) or spelling not in witness[2]:
                raise ValueError(f"Stale Wiktionary evidence: {entry_id} {kana}")
        word = entries[entry_id]
        index = review["senseIndex"]
        sense = word["sense"][index]
        reading = next(row for row in word["kana"] if row["text"] == kana)
        kanji = [form for form in word["kanji"] if form["text"] == spelling]
        english = [gloss["text"] for gloss in sense["gloss"] if gloss["lang"] == "eng"]
        tags = [tag for tag in sense["partOfSpeech"] if sense_pos(tag) == parts.get(source["pos"])]
        if (english != review["english"] or not tags or sense["dialect"] or sense["misc"]
                or not allowed(sense["appliesToKana"], kana) or not allowed(reading["appliesToKanji"], spelling)
                or not allowed(sense["appliesToKanji"], spelling) or not kanji and (word["kanji"] or kana != spelling)
                or not review["spanish"].strip()):
            raise ValueError(f"Stale JMdict evidence for Wiktionary review: {entry_id} {kana}")
        yield {"id": entry_id, "kana": [reading], "kanji": kanji, "sense": [{
            "partOfSpeech": tags, "gloss": [{"lang": "spa", "text": review["spanish"]}],
            "wiktionaryReview": {"senseIndex": index, "spelling": spelling, "english": english, **source},
        }]}
        seen.add(reading_key)


def reviewed_reading_variants(published, native_spanish):
    reviews = json.loads((ROOT / "scripts" / "spanish-lookup-reading-variants.json").read_bytes())
    wanted = {row[name] for row in reviews for name in ("entry", "donor")}
    english = {word["id"]: word for word in jmdict("eng") if word["id"] in wanted}
    spanish = {word["id"]: word for word in native_spanish if word["id"] in wanted}

    def applicable(word, kana):
        reading = next(row for row in word["kana"] if row["text"] == kana)
        kanji = [form for form in word["kanji"] if allowed(reading["appliesToKanji"], form["text"])]
        forms = [form["text"] for form in kanji] or [kana]
        senses = [(sense, {form for form in forms if allowed(sense["appliesToKanji"], form)})
                  for sense in word["sense"] if allowed(sense["appliesToKana"], kana)]
        applicable_senses = [(sense, spellings) for sense, spellings in senses if spellings]
        if len(applicable_senses) != 1 or applicable_senses[0][0]["dialect"]:
            raise ValueError(f"Ambiguous JMdict variant sense: {word['id']} {kana}")
        sense, spellings = applicable_senses[0]
        return reading, kanji, sense, spellings

    def english_glosses(sense):
        return sorted({gloss["text"].casefold() for gloss in sense["gloss"] if gloss["lang"] == "eng"})

    seen = set()
    for row in reviews:
        entry_id, donor_id = row["entry"], row["donor"]
        donor_kana, anchor = row["donorKana"], row["anchor"]
        _, _, donor_sense, donor_spellings = applicable(english[donor_id], donor_kana)
        _, _, spanish_sense, spanish_spellings = applicable(spanish[donor_id], donor_kana)
        source_glosses = [gloss["text"] for gloss in spanish_sense["gloss"] if gloss["lang"] == "spa"]
        if (entry_id == donor_id or english_glosses(donor_sense) != row["english"]
                or source_glosses != row["sourceSpanish"] or not row["spanish"].strip()
                or anchor not in (donor_spellings & spanish_spellings) | {donor_kana}):
            raise ValueError(f"Stale Spanish JMdict variant source: {donor_id} {donor_kana}")
        for kana in row["readings"]:
            reading_key = kana_key(kana)
            if reading_key in published or reading_key in seen:
                raise ValueError(f"Reviewed JMdict variant overlaps a published reading: {entry_id} {kana}")
            reading, kanji, sense, spellings = applicable(english[entry_id], kana)
            if row["method"] == "spelling":
                matches = anchor in spellings & donor_spellings & spanish_spellings
            elif row["method"] == "reference":
                matches = [anchor] in sense["related"] or [anchor, donor_kana] in sense["related"]
            else:
                raise ValueError(f"Unknown JMdict variant evidence: {entry_id} {kana}")
            if (not matches or english_glosses(sense) != row["english"] or "n-pr" in sense["partOfSpeech"]
                    or set(sense["partOfSpeech"]) != set(donor_sense["partOfSpeech"])
                    or set(sense["field"]) != set(donor_sense["field"])):
                raise ValueError(f"Stale reviewed JMdict reading variant: {entry_id} {kana}")
            yield {"id": entry_id, "kana": [reading], "kanji": kanji, "sense": [{
                "partOfSpeech": sense["partOfSpeech"],
                "appliesToKanji": sense["appliesToKanji"],
                "gloss": [{"lang": "spa", "text": row["spanish"]}],
                "readingVariantReview": {"entryId": donor_id, "kana": donor_kana, "anchor": anchor,
                                         "method": row["method"], "english": row["english"],
                                         "sourceSpanish": source_glosses},
            }]}
            seen.add(reading_key)


def reviewed_jmdict_glosses(published):
    reviews = json.loads((ROOT / "scripts" / "spanish-lookup-jmdict-reviewed.json").read_bytes())
    wanted = {row["entry"] for row in reviews}
    english = {word["id"]: word for word in jmdict("eng") if word["id"] in wanted}
    seen = set()
    for row in reviews:
        entry_id, kana = row["entry"], row["kana"]
        if kana_key(kana) in published or (entry_id, kana) in seen:
            raise ValueError(f"Reviewed JMdict gloss overlaps a published entry: {entry_id} {kana}")
        source = english[entry_id]
        reading = next(item for item in source["kana"] if item["text"] == kana)
        kanji = [form for form in source["kanji"] if allowed(reading["appliesToKanji"], form["text"])]
        spellings = [form["text"] for form in kanji] or [kana]
        translated = []
        seen_senses = set()
        for index, original, spanish in row["senses"]:
            sense = source["sense"][index]
            source_glosses = [gloss["text"] for gloss in sense["gloss"] if gloss["lang"] == "eng"]
            if (index < 0 or index in seen_senses or original != source_glosses or not spanish.strip()
                    or not allowed(sense["appliesToKana"], kana)
                    or not any(allowed(sense["appliesToKanji"], form) for form in spellings)):
                raise ValueError(f"Stale reviewed JMdict gloss: {entry_id} {kana} sense {index}")
            translated.append({"partOfSpeech": sense["partOfSpeech"],
                               "appliesToKanji": sense["appliesToKanji"],
                               "gloss": [{"lang": "spa", "text": spanish}],
                               "jmdictGlossReview": {"senseIndex": index, "english": original}})
            seen_senses.add(index)
        if not translated:
            raise ValueError(f"Missing reviewed JMdict gloss: {entry_id} {kana}")
        yield {"id": entry_id, "kana": [reading], "kanji": kanji, "sense": translated}
        seen.add((entry_id, kana))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wordnet", type=Path, required=True, help="Directory holding the en, ja, es 1.4 archives")
    parser.add_argument("--wikdict", type=Path, required=True, help="Directory holding the pinned 2026-11-26 WikDict archives")
    parser.add_argument("--jmdict-all", type=Path, required=True, help="Pinned multilingual JMdict archive for cross-checks")
    parser.add_argument("--wikipedia", type=Path, required=True, help="Directory holding the pinned Japanese Wikipedia SQL dumps")
    parser.add_argument("--krdict", type=Path, required=True, help="Directory holding the pinned KRDICT JA, EN, and ES glossary ZIPs")
    parser.add_argument("--jawiktionary", type=Path, help="Verify reviewed glosses against the pinned Spanish JSONL extract from Japanese Wiktionary")
    args = parser.parse_args()
    en, en_license = wordnet(args.wordnet, "en")
    ja, ja_license = wordnet(args.wordnet, "ja")
    es, es_license = wordnet(args.wordnet, "es")
    en_wik = wikdict(args.wikdict, "en")
    ja_wik = wikdict(args.wikdict, "ja")
    spelling_synsets = defaultdict(set)
    for synset in ja.keys() & en.keys() & es.keys():
        for spelling in ja[synset]:
            spelling_synsets[spelling].add(synset)
    english_synonyms = {synset: {lexical_key(term) for term in forms} for synset, forms in en.items()}
    native_spanish = jmdict("spa")
    published = {kana_key(reading["text"]) for word in native_spanish for reading in word["kana"]}
    additions = []
    for word in jmdict("eng"):
        for reading in word["kana"]:
            kana = reading["text"]
            if kana_key(kana) in published:
                continue
            kanji = [form for form in word["kanji"] if allowed(reading["appliesToKanji"], form["text"])]
            forms = [form["text"] for form in kanji] or [kana]
            translated = []
            for index, sense in enumerate(word["sense"]):
                if not allowed(sense["appliesToKana"], kana):
                    continue
                spellings = [form for form in forms if allowed(sense["appliesToKanji"], form)]
                english = [lexical_key(gloss["text"]) for gloss in sense["gloss"] if gloss["lang"] == "eng"]
                if not english:
                    continue
                tags = {sense_pos(tag) for tag in sense["partOfSpeech"]}
                linked = matching_wordnet_synset(english, tags, spellings, spelling_synsets, english_synonyms)
                if not linked:
                    continue
                _, synset, pos, overlap = linked
                direct = set().union(*(ja_wik[lexical_key(form), pos] for form in spellings))
                bilingual = set().union(*(en_wik[term, pos] for term in overlap))
                glosses = [form.replace("_", " ") for form in es[synset]
                           if re.fullmatch(r"[a-záéíóúüñ0-9][a-záéíóúüñ0-9_ -]{1,63}", form, re.I)
                           and lexical_key(form) in direct | bilingual]
                glosses.sort(key=lambda form: (lexical_key(form) not in direct, len(form), form.casefold(), form))
                verified = list(dict.fromkeys(glosses))[:3]
                if not verified:
                    continue
                verified = EDITORIAL.get((word["id"], english[0]), verified)
                if verified:
                    translated.append({
                        "partOfSpeech": [tag for tag in sense["partOfSpeech"] if sense_pos(tag) == pos],
                        "gloss": [{"lang": "spa", "text": form} for form in verified],
                        "evidence": [index, synset, sorted(overlap)],
                    })
            if translated:
                additions.append({"id": word["id"], "kana": [reading], "kanji": kanji, "sense": translated})
    wordnet_readings = {kana_key(row["text"]) for word in additions for row in word["kana"]}
    translations = {"en": en_wik, "ja": ja_wik, **{language: wikdict(args.wikdict, language)
                    for language in [*EUROPEAN_WIKDICT.values(), "es-ja"]}}
    known_readings = published | wordnet_readings | reviewed_lookup_readings()
    cross = list(cross_dictionary_additions(args.jmdict_all, known_readings, translations))
    cross_readings = {kana_key(row["text"]) for entry in cross for row in entry["kana"]}
    wikipedia = list(wikipedia_additions(args.wikipedia, args.jmdict_all, known_readings | cross_readings, translations))
    wikipedia_readings = {kana_key(row["text"]) for entry in wikipedia for row in entry["kana"]}
    reviewed = list(reviewed_wordnet_additions(known_readings | cross_readings | wikipedia_readings,
                                               spelling_synsets, english_synonyms))
    reviewed_readings = {kana_key(row["text"]) for entry in reviewed for row in entry["kana"]}
    reviewed_english = list(reviewed_english_wordnet_additions(
        known_readings | cross_readings | wikipedia_readings | reviewed_readings, english_synonyms, es, en_wik))
    reviewed_english_readings = {kana_key(row["text"]) for entry in reviewed_english for row in entry["kana"]}
    krdict = list(reviewed_krdict_additions(
        args.krdict, known_readings | cross_readings | wikipedia_readings | reviewed_readings | reviewed_english_readings))
    krdict_readings = {kana_key(row["text"]) for entry in krdict for row in entry["kana"]}
    reviewed_wiktionary = list(reviewed_jawiktionary_additions(
        known_readings | cross_readings | wikipedia_readings | reviewed_readings | reviewed_english_readings | krdict_readings,
        args.jawiktionary))
    wiktionary_readings = {kana_key(row["text"]) for entry in reviewed_wiktionary for row in entry["kana"]}
    confirmed_readings = (known_readings | cross_readings | wikipedia_readings | reviewed_readings
                          | reviewed_english_readings | krdict_readings | wiktionary_readings)
    reading_variants = list(reviewed_reading_variants(confirmed_readings, native_spanish))
    variant_readings = {kana_key(row["text"]) for entry in reading_variants for row in entry["kana"]}
    reviewed_jmdict = list(reviewed_jmdict_glosses(confirmed_readings | variant_readings))
    notices = {
        "wordnet": [
            {"language": language, "archiveSha256": WORDNET_HASHES[language], "license": license_text,
             "url": f"https://github.com/omwn/omw-data/releases/download/v1.4/omw-{language}-1.4.tar.xz"}
            for language, license_text in (("en", en_license), ("ja", ja_license), ("es", es_license))
        ],
        "wikdict": {
            "credit": "WikDict by Karl Bartel, from Wiktionary via DBnary",
            "url": "https://download.wikdict.com/dictionaries/stardict/",
            "license": "https://creativecommons.org/licenses/by-sa/4.0/",
            "archiveDate": "2026-11-26",
            "archiveSha256": WIKDICT_HASHES,
        },
        "multilingualJmdict": {"release": JMDICT, "archiveSha256": JMDICT_ALL_SHA256,
                               "url": f"https://github.com/scriptin/jmdict-simplified/releases/tag/{JMDICT.replace('+', '%2B')}"},
        "wikipedia": {"name": WIKIPEDIA_DUMP, "url": "https://dumps.wikimedia.org/jawiki/20261201/",
                      "archiveSha256": WIKIPEDIA_HASHES, "credit": "Japanese, English, and Spanish Wikipedia contributors",
                      "license": "https://creativecommons.org/licenses/by-sa/4.0/"},
        "krdict": {"credit": "Korean Basic Dictionary, National Institute of Korean Language",
                   "url": "https://krdict.korean.go.kr/kor/kboardPolicy/copyRightTermsInfo",
                   "license": "https://creativecommons.org/licenses/by-sa/2.0/kr/",
                   "export": f"https://github.com/Lyroxide/yomitan-ko-dic/releases/tag/{KRDICT_EXPORT}",
                   "archiveSha256": KRDICT_ASSETS},
        "jawiktionary": json.loads((ROOT / "scripts" / "spanish-lookup-jawiktionary-reviewed.json").read_bytes())["source"],
    }
    payload = json.dumps({"format": 1, "sources": notices,
                          "words": additions + cross + wikipedia + reviewed + reviewed_english + krdict + reviewed_wiktionary
                          + reading_variants + reviewed_jmdict},
                         ensure_ascii=False, separators=(",", ":"))
    output = SOURCE / "spanish-lookup-wordnet-1.4.json.gz"
    output.write_bytes(gzip.compress(payload.encode(), compresslevel=9, mtime=0))
    print(f"{len(additions)} WordNet entries, {len(cross)} cross-dictionary entries, "
          f"{len(wikipedia)} Wikipedia-linked entries, {len(reviewed)} reviewed WordNet entries, "
          f"{len(reviewed_english)} reviewed English WordNet entries, {len(krdict)} reviewed KRDICT entries, "
          f"{len(reviewed_wiktionary)} reviewed Wiktionary entries, {len(reading_variants)} reviewed JMdict variants, "
          f"{len(reviewed_jmdict)} directly reviewed JMdict entries, "
          f"{output.stat().st_size} bytes")


if __name__ == "__main__":
    main()
