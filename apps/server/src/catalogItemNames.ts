const text = {
  "amulet of the devout":"Амулет благочестия", "drum":"Барабан", "bag of holding":"Бездонная сумка",
  "ring of protection":"Кольцо защиты", "cloak of protection":"Плащ защиты", "bracers of defense":"Наручи защиты",
  "boots of speed":"Сапоги скорости", "boots of elvenkind":"Эльфийские сапоги", "cloak of elvenkind":"Эльфийский плащ",
  "ring of invisibility":"Кольцо невидимости", "boots of the winterlands":"Сапоги зимних земель",
  "decanter of endless water":"Графин бесконечной воды", "alchemy jug":"Алхимический сосуд",
  "dust of disappearance":"Пыль исчезновения", "immovable rod":"Неподвижный жезл", "carpet of flying":"Летающий ковёр",
  "potion of healing":"Зелье лечения", "potion of greater healing":"Зелье большого лечения", "potion of superior healing":"Зелье отличного лечения",
  "potion of supreme healing":"Зелье превосходного лечения", "universal solvent":"Универсальный растворитель",
};

const modifiers: Record<string, string> = {
  acid:"кислоты", aid:"помощи", air:"воздуха", alertness:"бдительности", animal:"животных", "animal friendship":"дружбы с животными",
  arcane:"тайной магии", awakening:"пробуждения", balance:"равновесия", battle:"битвы", blood:"крови", bravery:"храбрости",
  chilling:"холода", cold:"холода", command:"командования", comprehension:"понимания", control:"подчинения", courage:"отваги",
  danger:"опасности", darkness:"тьмы", dawn:"рассвета", death:"смерти", deception:"обмана", defense:"защиты", detection:"обнаружения",
  disguise:"маскировки", displacement:"смещения", doom:"гибели", dragon:"дракона", drain:"истощения", dream:"грёз", earth:"земли",
  endurance:"выносливости", escape:"побега", eternity:"вечности", fear:"страха", fire:"огня", "fire breath":"огненного дыхания",
  flight:"полёта", flying:"полёта", fog:"тумана", force:"силы", freedom:"свободы", frost:"мороза", fury:"ярости", giants:"великанов",
  glories:"славы", growth:"роста", guarding:"охраны", healing:"исцеления", health:"здоровья", heroism:"героизма", hope:"надежды",
  ice:"льда", illusion:"иллюзий", insight:"проницательности", intellect:"интеллекта", invisibility:"невидимости", jumping:"прыжка",
  knowledge:"знаний", life:"жизни", light:"света", lightning:"молний", luck:"удачи", magic:"магии", mastery:"мастерства", memory:"памяти",
  might:"могущества", mind:"разума", mist:"дымки", moon:"луны", nature:"природы", night:"ночи", oblivion:"забвения",
  paralysis:"паралича", peace:"мира", perception:"восприятия", poison:"яда", power:"могущества", protection:"защиты",
  radiance:"сияния", recovery:"восстановления", reflection:"отражения", renewal:"возрождения", resistance:"сопротивления",
  restoration:"восстановления", returning:"возвращения", ruin:"разрушения", secrets:"тайн", seeing:"зрения", shadow:"тени", shadows:"теней",
  shielding:"ограждения", silence:"тишины", sleep:"сна", speed:"скорости", stealth:"скрытности", storms:"бурь", strength:"силы",
  striking:"удара", summoning:"призыва", survival:"выживания", terror:"ужаса", thunder:"грома", time:"времени", travel:"путешествий",
  trickery:"хитрости", truth:"истины", understanding:"понимания", vengeance:"мести", vitality:"жизненной силы", warding:"оберега",
  warning:"предупреждения", water:"воды", "water breathing":"подводного дыхания", wind:"ветра", winter:"зимы", wisdom:"мудрости",
};

const words: Record<string, string> = {
  adamantine:"адамантиновый", alarm:"сигнализация", alchemist:"алхимик", ancient:"древний", anchor:"якорь", antidote:"противоядие",
  apparel:"одежда", amulet:"амулет", armor:"доспех", arrow:"стрела", arrows:"стрелы", axe:"топор", bag:"сумка", band:"обруч",
  barrel:"бочка", basket:"корзина", battleaxe:"боевой топор", bauble:"безделушка", bead:"бусина", bell:"колокол", bellows:"мехи",
  belt:"пояс", blanket:"одеяло", blade:"клинок", board:"доска", bolt:"болт", book:"книга", boots:"сапоги", bottle:"бутыль",
  bow:"лук", box:"коробка", bracelet:"браслет", bracers:"наручи", brazier:"жаровня", breastplate:"кираса", brooch:"брошь",
  broom:"метла", bucket:"ведро", bullet:"пуля", bullets:"пули", candle:"свеча", cap:"шапка", cape:"накидка", carpet:"ковёр",
  case:"футляр", chalice:"чаша", charm:"талисман", chisel:"зубило", circlet:"венец", cloak:"плащ", clothes:"одежда", club:"дубинка",
  coin:"монета", compass:"компас", cord:"шнур", crossbow:"арбалет", crown:"корона", crystal:"кристалл", cube:"куб",
  dagger:"кинжал", dart:"дротик", deck:"колода", diamond:"алмаз", disk:"диск", disguise:"грим", dowsing:"лозоходство", drum:"барабан",
  dust:"пыль", dye:"краситель", egg:"яйцо", elixir:"эликсир", emblem:"эмблема", essence:"эссенция", eye:"глаз", eyes:"глаза",
  feather:"перо", figurine:"фигурка", flask:"фляга", flail:"цеп", flute:"флейта", focus:"фокусировка", fork:"вилка", fragment:"осколок",
  gem:"самоцвет", gemstone:"драгоценный камень", gloves:"перчатки", goggles:"очки", greatsword:"двуручный меч", greataxe:"секира",
  hammer:"молот", harness:"упряжь", harp:"арфа", hat:"шляпа", helm:"шлем", helmet:"шлем", hide:"шкура", hood:"капюшон",
  horn:"рог", idol:"идол", ink:"чернила", instrument:"инструмент", iron:"железный", javelin:"метательное копьё", jug:"кувшин",
  keep:"крепость", key:"ключ", kit:"принадлежности", knife:"нож", lantern:"фонарь", light:"свет", lock:"замок", longsword:"длинный меч",
  longbow:"длинный лук", lute:"лютня", mace:"булава", mantle:"мантия", map:"карта", mask:"маска", maul:"кувалда", medallion:"медальон",
  mirror:"зеркало", mittens:"варежки", mortar:"ступка", musket:"мушкет", necklace:"ожерелье", needle:"игла", net:"сеть",
  notebook:"записная книжка", oil:"масло", orb:"сфера", page:"страница", parchment:"пергамент", pearl:"жемчужина", pendant:"подвеска",
  periapt:"медальон", pick:"клевец", pipe:"трубка", pipes:"свирель", pistol:"пистолет", plate:"латы", poison:"яд", pole:"шест",
  potion:"зелье", powder:"порошок", quill:"перо", quiver:"колчан", rations:"паёк", reliquary:"реликварий", ring:"кольцо",
  robe:"одеяние", rod:"жезл", rope:"верёвка", ruby:"рубин", saddle:"седло", satchel:"сумка", scale:"чешуя", scarab:"скарабей",
  scimitar:"скимитар", scroll:"свиток", seed:"семя", shard:"осколок", shears:"ножницы", shield:"щит", shoe:"башмак",
  shortsword:"короткий меч", shortbow:"короткий лук", sickle:"серп", signet:"перстень", sling:"праща", slippers:"туфли",
  spear:"копьё", spell:"заклинание", spellbook:"книга заклинаний", sphere:"сфера", staff:"посох", statuette:"статуэтка",
  steel:"стальной", stone:"камень", sundial:"солнечные часы", sword:"меч", tablet:"табличка", talisman:"талисман",
  tattoo:"татуировка", tent:"палатка", token:"жетон", tome:"фолиант", tool:"инструмент", tools:"инструменты", torch:"факел",
  trap:"ловушка", trident:"трезубец", urn:"урна", vial:"пузырёк", vest:"жилет", wand:"волшебная палочка", warhammer:"боевой молот",
  waterskin:"бурдюк", wax:"воск", whistle:"свисток", whip:"кнут", wings:"крылья", workshop:"мастерская", wraps:"обмотки",
};

const latin: Record<string, string> = {
  a:"а", b:"б", c:"к", d:"д", e:"е", f:"ф", g:"г", h:"х", i:"и", j:"дж", k:"к", l:"л", m:"м", n:"н", o:"о", p:"п",
  q:"к", r:"р", s:"с", t:"т", u:"у", v:"в", w:"в", x:"кс", y:"й", z:"з", ch:"ч", sh:"ш", th:"т", ph:"ф", oo:"у", ee:"и",
};
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const tokens: Record<string, string> = { ...words, ...text };
const render = (s: string) => s.replace(/[a-z]+/gi, (token) => {
  const lower = token.toLowerCase();
  const translated = tokens[lower] ?? lower.replace(/ch|sh|th|ph|oo|ee|[a-z]/g, (part) => latin[part]);
  return token[0] === token[0].toUpperCase() ? capitalize(translated) : translated;
});

export function catalogName(name: string): string {
  const lower = name.toLowerCase();
  const level = /^spell scroll \((cantrip|\d+(?:st|nd|rd|th))\)$/i.exec(name)?.[1];
  if (level) return level === "cantrip" ? "Свиток заговора" : `Свиток заклинания ${parseInt(level, 10)}-го круга`;
  if (Object.hasOwn(text, lower)) return text[lower as keyof typeof text];
  const phrase = /^(.+?) of (?:the )?(.+)$/i.exec(name);
  if (phrase) return `${capitalize(render(phrase[1]))} ${modifiers[phrase[2].toLowerCase()] ?? render(phrase[2])}`;
  return capitalize(render(name));
}
