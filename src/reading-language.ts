export const READING_LANGUAGES = ["fr", "en", "es", "de", "it", "pt", "nl"] as const;
export type ReadingLanguage = (typeof READING_LANGUAGES)[number];

const COMMON_WORDS = {
  fr: "le la les l des du d une un et est dans que qu qui pour pas sur au aux ce c cette ces il ils elle elles avec plus par sont vous nous ou où ne n se s je j on son sa ses leur mais tout tous comme été être fait même sans ont à y si",
  en: "the of and to in is that for it was with as on are this be by from at or you not he she have a an his her its they were which had but has all there their one we will would been when who no can if any shall everyone",
  es: "el la los las de que y en un una del por con para es se no su al como más pero lo sus fue o ha son sin sobre este esta entre cuando muy ya también hay era ser desde todo todos sido tiene toda nos ni donde está persona",
  pt: "o a os as de que e em um uma do da por com para é se não seu ao como mais mas dos foi na no das nos nas sua ou são pelo pela à ser também tem já está ele ela seus suas entre quando muito até isso aos às foram toda todo pessoa",
  it: "il la gli le di che e in un una del per con è si non suo al come più ma lo della sono era i da l dei alla nel ha delle nella anche ed o dal sua dalla essere questo questa stato ai degli su cui d ogni loro diritto individuo",
  de: "der die das und in zu den ist nicht von mit ein eine auf für sich dem des es im er sie wie auch war oder als an einer einen einem werden wird aus bei hat nach sind dass ich zum zur um noch nur über vor durch haben man wir kann jeder seine",
  nl: "de het een en van in is dat op te voor met zijn niet aan er om ook als maar bij hij was naar door of die wordt worden heeft tot uit dit deze ze hun over werd nog wel geen ik dan zich kan onder haar tegen ieder elke",
  ca: "el la els les de que i en un una del per amb a és es no seu al com més però ho dels va l d ha són o aquest aquesta als pel seva sobre entre també ser van tot sense s n tota persona té dret",
  gl: "o a os as de que e en un unha do da por con para é se non seu ao como máis pero dos foi na no das nos nas súa ou son polo pola á ser tamén ten xa está el ela toda persoa dereito",
  ast: "el la los les de que y en un una del por con pa ye se nun so al como más pero lo fue na nel tamién ser toa dellos asturies persona tien derechu a",
  ro: "și de în la a cu pe o care nu este din un să că pentru mai sau ale al se au prin ca fi sunt lui ei fost sa orice persoană are dreptul unei",
  sv: "och i att det som en på är av för med den till inte har de om ett var men sig från vid kan eller ska han hon under så efter man rätt",
  da: "og i at det som en på er af for med den til ikke har de om et var men sig fra ved kan eller skal han hun under så efter man ret enhver",
  no: "og i å det som en på er av for med den til ikke har de om et var men seg fra ved kan eller skal han hun under så etter man rett enhver",
  pl: "i w na z się że do nie to jest o jak po za od przez dla są co tym był czy ale oraz lub jego ma każdy prawo ze człowiek",
  cs: "a v se na je že o s z do to i ve k by jako za pro po který jsou ale nebo být jeho má každý právo která při",
  sk: "a v sa na je že o s z do to i vo k by ako za pre po ktorý sú ale alebo byť jeho má každý právo pri",
  hr: "i u je se na da su za od s o koji a ne kao iz ili bi do po što nije ima svatko pravo biti bez",
  sl: "in je v se na da so za od z o ki ne kot iz ali bi do po ni ima vsakdo pravico biti brez pri",
  hu: "a az és hogy nem is egy van meg ez ki de volt mint csak vagy el már kell azt minden valamint személynek joga",
  fi: "ja on ei se että oli hän ovat joka mutta tai kuin sen ole myös niin kun jokaisella oikeus hänen tulee",
  tr: "ve bir bu için ile da de olan olarak çok daha gibi ne o kadar her sonra değil ya var hakkı şahsın veya",
  id: "yang dan di dengan untuk dari ini itu dalam tidak adalah pada ke akan oleh atau juga orang sebagai telah setiap hak",
  la: "et in est non ad ut cum quod qui ex sed si de quae ab per esse a aut sunt enim atque eius omnes ius quisque",
  af: "die en van in is nie het dat vir te wat met op om sy hy was as deur aan word sal by ook of maar elkeen reg n se vanaf waar ander tussen oor suid naam eeu hulle",
  lb: "de an ass d vun den dat fir mat net e eng op ze si och als oder huet am et zu ginn dass wéi jiddereen recht gouf hien gëtt zanter bis dës nach vum si war mam dësen uechter",
  et: "ja on ei et see ta oli kui mis ka ning või selle tema aga oma igal inimesel õigus",
  lv: "un ir ka no ar par uz kas nav bija viņš vai kā tiesības katram cilvēkam pie savu ikvienam",
  lt: "ir yra kad į su iš ne tai kaip o buvo ar bet jo dėl kiekvienas turi teisę žmogus arba",
  eu: "eta da ez bat du dira den izan edo ere dute egin bere gizon orok pertsona guztiek eskubidea dituen",
  vi: "và của là có được trong không cho người một các với đã để những này quyền mọi hay đều",
  sw: "na ya wa kwa ni za katika la au kuwa hii yake cha haki kila mtu ana watu",
  cy: "y yn a i r o ar yr ac mae ei am ym hawl gan bawb neu eu wedi bod",
  ga: "an na agus ar i is le a go sé do den ag nó leis duine ceart gach chun",
  sq: "e të në dhe që një me për është nga i ka si së nuk kjo ose drejtë gjithkush",
  is: "og að í er sem á það við en ekki til var hann af með fyrir um eða ber réttur hver manna",
  br: "an ar hag a da eo en ha e war gant evit ur eus o ket gwir pep den vez",
  oc: "lo la los las de que e en un una del per amb es se non al coma mas dels a son o dins sus drech persona tota",
} as const;

type KnownLanguage = keyof typeof COMMON_WORDS;

const LANGUAGES_OF = new Map<string, KnownLanguage[]>();
for (const language of Object.keys(COMMON_WORDS) as KnownLanguage[]) {
  for (const word of COMMON_WORDS[language].split(" ")) LANGUAGES_OF.set(word, [...(LANGUAGES_OF.get(word) ?? []), language]);
}

const MIN_WORDS = 5;
const MAX_WORDS = 2000;
const MIN_SHARE = 0.12;

export function primaryCode(code: string | null | undefined): string {
  return code?.trim().toLowerCase().split(/[-_]/)[0] ?? "";
}

export function readingLanguage(code: string | null | undefined): ReadingLanguage | null {
  const primary = primaryCode(code);
  return READING_LANGUAGES.find((language) => language === primary) ?? null;
}

export type Guess = ReadingLanguage | "other" | null;

export function guessReadingLanguage(text: string): Guess {
  const words = text.normalize("NFC").toLowerCase().match(/\p{L}+/gu)?.slice(0, MAX_WORDS) ?? [];
  if (words.length < MIN_WORDS) return null;
  if (words.filter((word) => /\p{Script=Latin}/u.test(word)).length < words.length / 2) return "other";
  const found = new Map<KnownLanguage, { count: number; weight: number }>();
  for (const word of words) {
    const languages = LANGUAGES_OF.get(word) ?? [];
    for (const language of languages) {
      const { count, weight } = found.get(language) ?? { count: 0, weight: 0 };
      found.set(language, { count: count + 1, weight: weight + 1 / languages.length });
    }
  }
  const [best] = [...found].sort(([, a], [, b]) => b.weight - a.weight);
  if (!best || best[1].count / words.length < MIN_SHARE) return null;
  return READING_LANGUAGES.find((language) => language === best[0]) ?? "other";
}

export function documentLanguage(declared: string | null | undefined, sample: string): Guess {
  const guess = guessReadingLanguage(sample);
  const named = readingLanguage(declared);
  if (guess && guess !== "fr" && guess !== "en" && !named && primaryCode(declared) in COMMON_WORDS) return "other";
  if (guess) return guess;
  if (declared?.trim()) return named ?? "other";
  return null;
}
