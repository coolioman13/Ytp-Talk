// Mario Talk — Comprehensive English G2P Engine
// Combines 125,965-word offline CMUDict + custom Hotel Mario/YTP lexicon +
// number/abbreviation normalizer + morphological stemmer + full NRL (Elovitz) G2P fallback.

(function (global) {
  "use strict";

  const VOWEL_SET = new Set([
    "AA","AE","AH","AO","AW","AY","EH","ER","EY","IH","IY","OW","OY","UH","UW"
  ]);

  let dictMap = null;
  let charToSym = null;

  function ensureDict() {
    if (dictMap) return;
    dictMap = new Map();
    charToSym = {};
    const syms = global.CMU_SYMS || [];
    const chars = global.CMU_CHARS || "";
    for (let i = 0; i < syms.length; i++) {
      charToSym[chars[i]] = syms[i];
    }
    const raw = global.CMU_RAW || "";
    if (!raw) return;
    let start = 0;
    const len = raw.length;
    while (start < len) {
      let end = raw.indexOf(";", start);
      if (end === -1) end = len;
      const colon = raw.indexOf(":", start);
      if (colon !== -1 && colon < end) {
        const w = raw.slice(start, colon);
        const code = raw.slice(colon + 1, end);
        dictMap.set(w, code);
      }
      start = end + 1;
    }
  }

  function decodeCode(code) {
    const out = [];
    for (let i = 0; i < code.length; i++) {
      const sym = charToSym[code[i]];
      if (!sym) continue;
      const last = sym[sym.length - 1];
      if (last === "0" || last === "1" || last === "2") {
        out.push({ ph: sym.slice(0, -1), st: parseInt(last, 10) });
      } else {
        out.push({ ph: sym, st: 0 });
      }
    }
    return out;
  }

  const EXTRA_LEXICON = {
    "sandvich": "S AE1 N D V IH0 CH",
    "sasha": "S AA1 SH AH0",
    "uber": "UW1 B ER0",
    "ubercharge": "UW1 B ER0 CH AA2 R JH",
    "medigun": "M EH1 D IY0 G AH2 N",
    "demoman": "D EH1 M OW0 M AE2 N",
    "archimedes": "AA2 R K AH0 M IY1 D IY0 Z",
    "teleporter": "T EH1 L AH0 P AO2 R T ER0",
    "dispenser": "D IH0 S P EH1 N S ER0",
    "sentry": "S EH1 N T R IY0",
    "sapper": "S AE1 P ER0",
    "maggot": "M AE1 G AH0 T",
    "maggots": "M AE1 G AH0 T S",
    "bonk": "B AA1 NG K",
    "wanker": "W AE1 NG K ER0",
    "pardner": "P AA1 R D N ER0",
    "dummkopf": "D UH1 M K AO2 P F",
    "schweinhund": "SH V AY1 N HH UH2 N D",
    "oktoberfest": "AA0 K T OW1 B ER0 F EH2 S T",
    "rubies": "R UW1 B IY0 Z",
    "rupees": "R UW1 P IY0 Z",
    "lampoil": "L AE1 M P OY2 L",
    "mmm": "M",
    "pyro": "P AY1 R OW0",
    "scout": "S K AW1 T",
    "heavy": "HH EH1 V IY0",
    "soldier": "S OW1 L JH ER0",
    "engineer": "EH2 N JH AH0 N IH1 R",
    "medic": "M EH1 D IH0 K",
    "sniper": "S N AY1 P ER0",
    "spy": "S P AY1",
    "robotnik": "R OW0 B AA1 T N IH0 K",
    "eggman": "EH1 G M AE2 N",
    "mobius": "M OW1 B IY0 AH0 S",
    "pingas": "P IH1 NG G AH0 S",
    "breezie": "B R IY1 Z IY0",
    "nincombot": "N IH1 NG K AH0 M B AA2 T",
    "koridai": "K AO1 R AH0 D AY2",
    "gamelon": "G AE1 M AH0 L AA2 N",
    "hyrule": "HH AY1 R UW2 L",
    "ganon": "G AE1 N AH0 N",
    "gwonam": "G W AA1 N AH0 M",
    "harkinian": "HH AA0 R K IH1 N IY0 AH0 N",
    "onkled": "AA1 NG K AH0 L D",
    "squadalah": "S K W AA0 D AH0 L AA1",
    "triforce": "T R AY1 F AO2 R S",
    "freeman": "F R IY1 M AH0 N",
    "alyx": "AE1 L IH0 K S",
    "kleiner": "K L AY1 N ER0",
    "lamarr": "L AH0 M AA1 R",
    "vortigaunt": "V AO1 R T AH0 G AO2 N T",
    "vortigaunts": "V AO1 R T AH0 G AO2 N T S",
    "ravenholm": "R EY1 V AH0 N HH OW2 L M",
    "headcrab": "HH EH1 D K R AE2 B",
    "headcrabs": "HH EH1 D K R AE2 B Z",
    "aperture": "AE1 P ER0 CH ER0",
    "glados": "G L AE1 D AA2 S",
    "wheatley": "W IY1 T L IY0",
    "neurotoxin": "N UH0 R OW0 T AA1 K S AH0 N",
    "saferoom": "S EY1 F R UW2 M",
    "medkit": "M EH1 D K IH2 T",
    "zomboss": "Z AA1 M B AO2 S",
    "zombox": "Z AA1 M B AA2 K S",
    "zombomb": "Z AA1 M B AA2 M",
    "papyrus": "P AH0 P AY1 R AH0 S",
    "undyne": "AH0 N D AY1 N",
    "bonerific": "B OW1 N ER0 IH2 F IH0 K",
    "undertale": "AH1 N D ER0 T EY2 L",
    "sans": "S AE1 N Z",
    "shat": "SH AE1 T",
    "meself": "M IY0 S EH1 L F",
    "whoopee": "W UH1 P IY0",
    "lampshade": "L AE1 M P SH EY2 D"
  };

  function lookupExact(word) {
    ensureDict();
    if (EXTRA_LEXICON[word]) {
      return EXTRA_LEXICON[word].split(" ").map(parseArpa).filter(Boolean);
    }
    const code = dictMap.get(word);
    if (!code) return null;
    return decodeCode(code);
  }

  // ---------- Number & Abbreviation Normalization ----------
  const ONES = ["zero","one","two","three","four","five","six","seven","eight","nine",
    "ten","eleven","twelve","thirteen","fourteen","fifteen","sixteen","seventeen","eighteen","nineteen"];
  const TENS = ["","","twenty","thirty","forty","fifty","sixty","seventy","eighty","ninety"];
  const ORDINAL_MAP = {
    one:"first", two:"second", three:"third", five:"fifth", eight:"eighth", nine:"ninth",
    twelve:"twelfth", twenty:"twentieth", thirty:"thirtieth", forty:"fortieth",
    fifty:"fiftieth", sixty:"sixtieth", seventy:"seventieth", eighty:"eightieth", ninety:"ninetieth"
  };

  function intToWords(n) {
    n = Math.floor(Math.abs(n));
    if (n < 20) return ONES[n];
    if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
    if (n < 1000) return ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " " + intToWords(n % 100) : "");
    if (n < 1000000) return intToWords(Math.floor(n / 1000)) + " thousand" + (n % 1000 ? " " + intToWords(n % 1000) : "");
    if (n < 1000000000) return intToWords(Math.floor(n / 1000000)) + " million" + (n % 1000000 ? " " + intToWords(n % 1000000) : "");
    return intToWords(Math.floor(n / 1000000000)) + " billion" + (n % 1000000000 ? " " + intToWords(n % 1000000000) : "");
  }

  function numberToOrdinal(n) {
    const words = intToWords(n).split(" ");
    const last = words[words.length - 1];
    if (ORDINAL_MAP[last]) words[words.length - 1] = ORDINAL_MAP[last];
    else if (last.endsWith("y")) words[words.length - 1] = last.slice(0, -1) + "ieth";
    else words[words.length - 1] = last + "th";
    return words.join(" ");
  }

  function yearOrIntToWords(str) {
    const n = parseInt(str, 10);
    if (!Number.isFinite(n)) return str;
    if (str.length === 4 && n >= 1100 && n <= 2099) {
      const hi = Math.floor(n / 100);
      const lo = n % 100;
      if (lo === 0) return intToWords(hi) + " hundred";
      if (hi === 20 && lo < 10) return "two thousand " + ONES[lo];
      if (lo < 10) return intToWords(hi) + " oh " + ONES[lo];
      return intToWords(hi) + " " + intToWords(lo);
    }
    return intToWords(n);
  }

  const ABBREV = {
    "mr.": "mister", "mrs.": "missus", "ms.": "miz", "dr.": "doctor",
    "prof.": "professor", "st.": "saint", "vs.": "versus", "etc.": "et cetera",
    "jr.": "junior", "sr.": "senior", "inc.": "incorporated", "dept.": "department",
    "gov.": "governor", "gen.": "general", "capt.": "captain", "lt.": "lieutenant",
    "fig.": "figure", "vol.": "volume", "no.": "number"
  };

  function normalizeText(text) {
    let s = text;
    // Currency: $12.50 or $5
    s = s.replace(/\$(\d+(?:,\d{3})*)(?:\.(\d{1,2}))?/g, (_, d, c) => {
      const dollars = parseInt(d.replace(/,/g, ""), 10);
      let res = intToWords(dollars) + (dollars === 1 ? " dollar" : " dollars");
      if (c) {
        const cents = parseInt(c.padEnd(2, "0"), 10);
        if (cents > 0) res += " and " + intToWords(cents) + (cents === 1 ? " cent" : " cents");
      }
      return res;
    });
    // Percentages
    s = s.replace(/(\d+(?:\.\d+)?)%/g, (_, num) => {
      if (num.includes(".")) {
        const [a, b] = num.split(".");
        return intToWords(parseInt(a, 10)) + " point " + b.split("").map(x => ONES[+x]).join(" ") + " percent";
      }
      return intToWords(parseInt(num, 10)) + " percent";
    });
    // Ordinals (1st, 2nd, 3rd, 4th...)
    s = s.replace(/\b(\d+)(st|nd|rd|th)\b/gi, (_, num) => numberToOrdinal(parseInt(num, 10)));
    // Time (3:30)
    s = s.replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h, m) => {
      const hh = intToWords(parseInt(h, 10));
      const mm = parseInt(m, 10);
      if (mm === 0) return hh + " o'clock";
      if (mm < 10) return hh + " oh " + ONES[mm];
      return hh + " " + intToWords(mm);
    });
    // Decimals
    s = s.replace(/\b(\d+)\.(\d+)\b/g, (_, a, b) => {
      return intToWords(parseInt(a, 10)) + " point " + b.split("").map(x => ONES[+x]).join(" ");
    });
    // Commas in numbers & plain integers
    s = s.replace(/\b\d{1,3}(?:,\d{3})+\b/g, m => intToWords(parseInt(m.replace(/,/g, ""), 10)));
    s = s.replace(/\b(\d+)\b/g, (_, num) => {
      if (num.length > 9) return num.split("").map(x => ONES[+x]).join(" ");
      return yearOrIntToWords(num);
    });
    // Abbreviations
    s = s.replace(/\b(?:mr|mrs|ms|dr|prof|st|vs|etc|jr|sr|inc|dept|gov|gen|capt|lt|fig|vol|no)\./gi, m => {
      return ABBREV[m.toLowerCase()] || m;
    });
    // Common symbols
    s = s.replace(/\s*&\s*/g, " and ");
    s = s.replace(/\s*\+\s*/g, " plus ");
    s = s.replace(/\s*=\s*/g, " equals ");
    s = s.replace(/@/g, " at ");
    return s;
  }

  // ---------- Morphological Stemmer & Suffix Rules ----------
  function isVoicedEnd(ph) {
    return VOWEL_SET.has(ph) || "B D DH G JH L M N NG R V W Y Z ZH".split(" ").includes(ph);
  }
  function isSibilantEnd(ph) {
    return ph === "S" || ph === "Z" || ph === "SH" || ph === "ZH" || ph === "CH" || ph === "JH";
  }

  function morphLookup(word) {
    const exact = lookupExact(word);
    if (exact) return exact;

    // Possessive 's
    if (word.endsWith("'s") && word.length > 2) {
      const base = lookupExact(word.slice(0, -2)) || morphLookup(word.slice(0, -2));
      if (base && base.length) {
        const last = base[base.length - 1].ph;
        if (isSibilantEnd(last)) return base.concat([{ ph: "IH", st: 0 }, { ph: "Z", st: 0 }]);
        return base.concat([{ ph: isVoicedEnd(last) ? "Z" : "S", st: 0 }]);
      }
    }
    // Strip trailing apostrophe (e.g. talkin')
    if (word.endsWith("in'") && word.length > 3) {
      const base = lookupExact(word.slice(0, -1) + "g");
      if (base && base.length && base[base.length - 1].ph === "NG") {
        const copy = base.slice();
        copy[copy.length - 1] = { ph: "N", st: 0 };
        return copy;
      }
    }
    // Hyphenated words
    if (word.includes("-")) {
      const parts = word.split("-").filter(Boolean);
      if (parts.length > 1) {
        const joined = [];
        for (const p of parts) {
          const ph = wordToPhonemes(p);
          for (const x of ph) joined.push(x);
        }
        if (joined.length) return joined;
      }
    }
    // Common prefixes
    const prefixes = [
      ["un", "AH1 N"], ["re", "R IY0"], ["pre", "P R IY0"], ["non", "N AA1 N"],
      ["over", "OW1 V ER0"], ["under", "AH1 N D ER0"], ["super", "S UW1 P ER0"],
      ["mega", "M EH1 G AH0"], ["ultra", "AH1 L T R AH0"], ["anti", "AE1 N T IY0"],
      ["multi", "M AH1 L T IY0"], ["hyper", "HH AY1 P ER0"], ["mini", "M IH1 N IY0"],
      ["micro", "M AY1 K R OW0"], ["auto", "AO1 T OW0"], ["cyber", "S AY1 B ER0"],
      ["out", "AW1 T"], ["mis", "M IH1 S"], ["dis", "D IH1 S"]
    ];
    for (const [pre, pstr] of prefixes) {
      if (word.startsWith(pre) && word.length > pre.length + 2) {
        const rest = lookupExact(word.slice(pre.length));
        if (rest) {
          const prePhs = pstr.split(" ").map(parseArpa);
          return prePhs.concat(rest);
        }
      }
    }
    // Common suffixes
    if (word.endsWith("s") && word.length > 3 && !word.endsWith("ss")) {
      let stem = null;
      if (word.endsWith("ies")) stem = lookupExact(word.slice(0, -3) + "y");
      if (!stem && word.endsWith("es")) stem = lookupExact(word.slice(0, -2)) || lookupExact(word.slice(0, -1));
      if (!stem) stem = lookupExact(word.slice(0, -1));
      if (stem && stem.length) {
        const last = stem[stem.length - 1].ph;
        if (isSibilantEnd(last)) return stem.concat([{ ph: "IH", st: 0 }, { ph: "Z", st: 0 }]);
        return stem.concat([{ ph: isVoicedEnd(last) ? "Z" : "S", st: 0 }]);
      }
    }
    if (word.endsWith("ed") && word.length > 4) {
      let stem = lookupExact(word.slice(0, -2)) || lookupExact(word.slice(0, -1));
      if (!stem && word.endsWith("ied")) stem = lookupExact(word.slice(0, -3) + "y");
      if (!stem && word[word.length - 3] === word[word.length - 4]) stem = lookupExact(word.slice(0, -3));
      if (stem && stem.length) {
        const last = stem[stem.length - 1].ph;
        if (last === "T" || last === "D") return stem.concat([{ ph: "IH", st: 0 }, { ph: "D", st: 0 }]);
        return stem.concat([{ ph: isVoicedEnd(last) ? "D" : "T", st: 0 }]);
      }
    }
    if (word.endsWith("ing") && word.length > 5) {
      let stem = lookupExact(word.slice(0, -3)) || lookupExact(word.slice(0, -3) + "e");
      if (!stem && word[word.length - 4] === word[word.length - 5]) stem = lookupExact(word.slice(0, -4));
      if (stem && stem.length) return stem.concat([{ ph: "IH", st: 0 }, { ph: "NG", st: 0 }]);
    }
    const suffixes = [
      ["ly", "L IY0"], ["ness", "N AH0 S"], ["ment", "M AH0 N T"], ["ful", "F AH0 L"],
      ["less", "L AH0 S"], ["able", "AH0 B AH0 L"], ["ible", "AH0 B AH0 L"],
      ["er", "ER0"], ["est", "IH0 S T"], ["ish", "IH0 SH"], ["ist", "IH0 S T"],
      ["ism", "IH0 Z AH0 M"], ["ize", "AY2 Z"], ["ify", "AH0 F AY2"]
    ];
    for (const [suf, pstr] of suffixes) {
      if (word.endsWith(suf) && word.length > suf.length + 2) {
        const baseStr = word.slice(0, -suf.length);
        let stem = lookupExact(baseStr) || lookupExact(baseStr + "e");
        if (!stem && baseStr.endsWith("i")) stem = lookupExact(baseStr.slice(0, -1) + "y");
        if (!stem && baseStr.length > 2 && baseStr[baseStr.length - 1] === baseStr[baseStr.length - 2]) {
          stem = lookupExact(baseStr.slice(0, -1));
        }
        if (stem) return stem.concat(pstr.split(" ").map(parseArpa));
      }
    }
    // Compound word split (e.g. "mariokart", "spaghettiman", "cheeseburger")
    if (word.length >= 6) {
      for (let cut = 3; cut <= word.length - 3; cut++) {
        const left = lookupExact(word.slice(0, cut));
        if (!left) continue;
        const right = lookupExact(word.slice(cut));
        if (right) return left.concat(right);
      }
    }
    return null;
  }

  function parseArpa(tok) {
    const clean = tok.toUpperCase().replace(/[^A-Z0-2]/g, "");
    if (!clean) return null;
    const last = clean[clean.length - 1];
    if (last === "0" || last === "1" || last === "2") {
      return { ph: clean.slice(0, -1), st: parseInt(last, 10) };
    }
    return { ph: clean, st: VOWEL_SET.has(clean) ? 1 : 0 };
  }

  // ---------- Classic NRL / Elovitz English Grapheme-to-Phoneme Rule Engine ----------
  // Handles ANY out-of-vocabulary, fantasy, meme, or gibberish word cleanly!
  const LETTER_NAMES = {
    a:"EY1", b:"B IY1", c:"S IY1", d:"D IY1", e:"IY1", f:"EH1 F", g:"JH IY1",
    h:"EY1 CH", i:"AY1", j:"JH EY1", k:"K EY1", l:"EH1 L", m:"EH1 M", n:"EH1 N",
    o:"OW1", p:"P IY1", q:"K Y UW1", r:"AA1 R", s:"EH1 S", t:"T IY1", u:"Y UW1",
    v:"V IY1", w:"D AH1 B AH0 L Y UW0", x:"EH1 K S", y:"W AY1", z:"Z IY1"
  };

  function nrlRulesG2P(rawWord) {
    const w = rawWord.toLowerCase().replace(/[^a-z]/g, "");
    if (!w) return [];
    // If all consonants and <= 4 letters (acronyms like "brb", "tbh", "smh", "fbi"), spell out!
    if (w.length <= 4 && !/[aeiouy]/.test(w)) {
      const spelled = [];
      for (const ch of w) {
        const nm = LETTER_NAMES[ch];
        if (nm) nm.split(" ").forEach(t => spelled.push(parseArpa(t)));
      }
      return spelled;
    }
    const out = [];
    const push = (str) => {
      if (!str) return;
      for (const tok of str.split(" ")) {
        const p = parseArpa(tok);
        if (p) out.push(p);
      }
    };
    const isV = (c) => !!c && "aeiouy".includes(c);
    const isFrontV = (c) => !!c && "eiy".includes(c);
    let i = 0;
    const n = w.length;
    while (i < n) {
      const rem = w.slice(i);
      const prev = i > 0 ? w[i - 1] : "";
      const c = w[i];
      const next = i + 1 < n ? w[i + 1] : "";
      const next2 = i + 2 < n ? w[i + 2] : "";

      // Multi-letter patterns first (ordered longest -> shortest)
      if (rem.startsWith("tion")) { push("SH AH0 N"); i += 4; continue; }
      if (rem.startsWith("sion")) { push(isV(prev) ? "ZH AH0 N" : "SH AH0 N"); i += 4; continue; }
      if (rem.startsWith("ough")) { push("AO1"); i += 4; continue; }
      if (rem.startsWith("eigh")) { push("EY1"); i += 4; continue; }
      if (rem.startsWith("igh"))  { push("AY1"); i += 3; continue; }
      if (rem.startsWith("tch"))  { push("CH"); i += 3; continue; }
      if (rem.startsWith("dge"))  { push("JH"); i += 3; continue; }
      if (rem.startsWith("sch"))  { push("S K"); i += 3; continue; }
      if (rem.startsWith("que") && i + 3 === n) { push("K"); i += 3; continue; }
      if (rem.startsWith("ing") && i + 3 === n) { push("IH0 NG"); i += 3; continue; }
      if (rem.startsWith("air"))  { push("EH1 R"); i += 3; continue; }
      if (rem.startsWith("ear"))  { push("IH1 R"); i += 3; continue; }
      if (rem.startsWith("oor"))  { push("AO1 R"); i += 3; continue; }
      if (rem.startsWith("our"))  { push("AW1 ER0"); i += 3; continue; }
      if (rem.startsWith("ure") && i + 3 === n) { push("ER0"); i += 3; continue; }
      if (rem.startsWith("ble") && i + 3 === n) { push("B AH0 L"); i += 3; continue; }
      if (rem.startsWith("ple") && i + 3 === n) { push("P AH0 L"); i += 3; continue; }
      if (rem.startsWith("tle") && i + 3 === n) { push("T AH0 L"); i += 3; continue; }
      if (rem.startsWith("dle") && i + 3 === n) { push("D AH0 L"); i += 3; continue; }
      if (rem.startsWith("gle") && i + 3 === n) { push("G AH0 L"); i += 3; continue; }
      if (rem.startsWith("kle") && i + 3 === n) { push("K AH0 L"); i += 3; continue; }

      // Digraphs
      if (rem.startsWith("ch")) { push("CH"); i += 2; continue; }
      if (rem.startsWith("sh")) { push("SH"); i += 2; continue; }
      if (rem.startsWith("th")) { push(i === 0 && (rem === "the" || rem === "this" || rem === "that" || rem === "they" || rem === "them") ? "DH" : "TH"); i += 2; continue; }
      if (rem.startsWith("ph")) { push("F"); i += 2; continue; }
      if (rem.startsWith("wh")) { push("W"); i += 2; continue; }
      if (rem.startsWith("ng")) { push("NG"); i += 2; continue; }
      if (rem.startsWith("nk")) { push("NG K"); i += 2; continue; }
      if (rem.startsWith("ck")) { push("K"); i += 2; continue; }
      if (rem.startsWith("qu")) { push("K W"); i += 2; continue; }
      if (rem.startsWith("kn") && i === 0) { push("N"); i += 2; continue; }
      if (rem.startsWith("wr") && i === 0) { push("R"); i += 2; continue; }
      if (rem.startsWith("gh")) { if (i === 0) push("G"); i += 2; continue; }
      if (rem.startsWith("mb") && i + 2 === n) { push("M"); i += 2; continue; }
      if (rem.startsWith("ee")) { push("IY1"); i += 2; continue; }
      if (rem.startsWith("ea")) { push("IY1"); i += 2; continue; }
      if (rem.startsWith("oo")) { push(next2 === "k" ? "UH1" : "UW1"); i += 2; continue; }
      if (rem.startsWith("ou")) { push("AW1"); i += 2; continue; }
      if (rem.startsWith("ow")) { push(i + 2 === n ? "OW1" : "AW1"); i += 2; continue; }
      if (rem.startsWith("oi") || rem.startsWith("oy")) { push("OY1"); i += 2; continue; }
      if (rem.startsWith("ai") || rem.startsWith("ay")) { push("EY1"); i += 2; continue; }
      if (rem.startsWith("au") || rem.startsWith("aw")) { push("AO1"); i += 2; continue; }
      if (rem.startsWith("oa")) { push("OW1"); i += 2; continue; }
      if (rem.startsWith("oe")) { push("OW1"); i += 2; continue; }
      if (rem.startsWith("ie")) { push("IY1"); i += 2; continue; }
      if (rem.startsWith("ei")) { push("EY1"); i += 2; continue; }
      if (rem.startsWith("eu") || rem.startsWith("ew")) { push("UW1"); i += 2; continue; }
      if (rem.startsWith("ui")) { push("UW1"); i += 2; continue; }
      if (rem.startsWith("ar")) { push("AA1 R"); i += 2; continue; }
      if (rem.startsWith("or")) { push("AO1 R"); i += 2; continue; }
      if (rem.startsWith("er") || rem.startsWith("ir") || rem.startsWith("ur")) { push("ER1"); i += 2; continue; }
      if (rem.startsWith("al") && !isV(next2)) { push("AO1 L"); i += 2; continue; }

      // Double consonant collapse
      if (c === next && !isV(c)) { i++; continue; }

      // Single letters
      const magicE = (next && !isV(next) && next2 === "e" && i + 3 === n);
      switch (c) {
        case "a": push(magicE ? "EY1" : (i + 1 === n ? "AH0" : "AE1")); break;
        case "e":
          if (i + 1 === n && n > 2 && out.some(p => VOWEL_SET.has(p.ph))) { /* silent final e */ }
          else if (magicE || i + 1 === n) push("IY1");
          else push("EH1");
          break;
        case "i": push(magicE ? "AY1" : (i + 1 === n ? "IY0" : "IH1")); break;
        case "o": push(magicE || i + 1 === n ? "OW1" : "AA1"); break;
        case "u": push(magicE ? "UW1" : "AH1"); break;
        case "y":
          if (i === 0) push("Y");
          else if (magicE) push("AY1");
          else if (i + 1 === n) push(n <= 3 ? "AY1" : "IY0");
          else push("IH1");
          break;
        case "b": push("B"); break;
        case "c": push(isFrontV(next) ? "S" : "K"); break;
        case "d": push("D"); break;
        case "f": push("F"); break;
        case "g": push(isFrontV(next) ? "JH" : "G"); break;
        case "h": if (i === 0 || isV(next)) push("HH"); break;
        case "j": push("JH"); break;
        case "k": push("K"); break;
        case "l": push("L"); break;
        case "m": push("M"); break;
        case "n": push("N"); break;
        case "p": push("P"); break;
        case "q": push("K"); break;
        case "r": push("R"); break;
        case "s": push(isV(prev) && isV(next) ? "Z" : "S"); break;
        case "t": push("T"); break;
        case "v": push("V"); break;
        case "w": if (i === 0 || isV(next)) push("W"); break;
        case "x": push(i === 0 ? "Z" : "K S"); break;
        case "z": push("Z"); break;
      }
      i++;
    }
    // Keep only first stressed vowel as primary stress (1), demote extras to secondary (2) or unstressed (0)
    let seenStress = false;
    for (const p of out) {
      if (VOWEL_SET.has(p.ph) && p.st === 1) {
        if (!seenStress) seenStress = true;
        else p.st = 0;
      }
    }
    return out;
  }

  function wordToPhonemes(word) {
    const clean = word.toLowerCase().replace(/^[^a-z']+|[^a-z']+$/g, "");
    if (!clean) return [];
    const found = morphLookup(clean);
    if (found && found.length) return found.map(x => ({ ph: x.ph, st: x.st }));
    const noApos = clean.replace(/'/g, "");
    if (noApos !== clean) {
      const f2 = morphLookup(noApos);
      if (f2 && f2.length) return f2.map(x => ({ ph: x.ph, st: x.st }));
    }
    return nrlRulesG2P(clean);
  }

  const SPEAKER_ALIASES = {
    "mario": "mario", "luigi": "luigi",
    "morshu": "morshu", "king": "king", "harkinian": "king", "kingharkinian": "king", "king_harkinian": "king",
    "link": "link", "gwonam": "gwonam", "ganon": "ganon",
    "robotnik": "robotnik", "eggman": "robotnik", "drrobotnik": "robotnik",
    "scratch": "scratch", "grounder": "grounder", "coconuts": "coconuts",
    "gman": "gman", "g-man": "gman",
    "breen": "breen", "wallace": "breen", "wallacebreen": "breen",
    "kleiner": "kleiner", "drkleiner": "kleiner", "isaac": "kleiner",
    "barney": "barney", "barneycalhoun": "barney",
    "grigori": "grigori", "fathergrigori": "grigori",
    "coach": "coach", "nick": "nick",
    "cave": "cave", "cavejohnson": "cave", "johnson": "cave",
    "glados": "glados", "wheatley": "wheatley",
    "zomboss": "zomboss", "drzomboss": "zomboss", "edgar": "zomboss",
    "papyrus": "papyrus", "pap": "papyrus",
    "sans": "sans",
    "heavy": "heavy", "hwguy": "heavy",
    "soldier": "soldier", "scout": "scout",
    "demoman": "demoman", "demo": "demoman",
    "engineer": "engineer", "engie": "engineer", "engi": "engineer",
    "medic": "medic", "sniper": "sniper", "spy": "spy"
  };

  function getSpeakerTagRegex() {
    return new RegExp(
      "\\[(" + Object.keys(SPEAKER_ALIASES).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + "|pause\\s*:\\s*[\\d.]+)\\]",
      "gi"
    );
  }

  // ---------- Full Dialogue Script Parser ----------
  // Supports:
  //  - Normal prose & punctuation (. ? ! , ; : ... newlines)
  //  - ALL CAPS or *word* emphasis
  //  - Inline tags: [mario], [robotnik]/[eggman], [king], [link], [gwonam], [ganon], [gman], [breen], [kleiner], [barney], [grigori], [coach], [nick], [cave], [glados], [wheatley], [zomboss], [papyrus], [heavy], custom [tag]s, [pause:0.5]
  //  - Raw ARPAbet override: /P R IH1 N S EH0 S/
  function parseScript(rawText, defaultSpeaker, allowSpeakerTags) {
    ensureDict();
    const items = [];
    const placeholders = [];
    let masked = rawText.replace(getSpeakerTagRegex(), (m) => {
      const idx = placeholders.length;
      placeholders.push(m);
      return ` __TAG${idx}__ `;
    });
    masked = masked.replace(/\/([A-Za-z0-2\s]+)\//g, (m) => {
      const idx = placeholders.length;
      placeholders.push(m);
      return ` __PH${idx}__ `;
    });
    // Normalize numbers/currency/abbreviations
    masked = normalizeText(masked);

    // Split into phrases by major punctuation / newlines / tags
    const tokenRe = /(__TAG\d+__|__PH\d+__|\n+|\.{3}|[.?!,;:]|\*[A-Za-z0-9'\-]+\*|[A-Za-z][A-Za-z'\-]*)/g;
    let curSpeaker = defaultSpeaker || "mario";
    let curWords = [];
    let m;

    const flushPhrase = (punctType, customPause) => {
      if (curWords.length > 0) {
        items.push({
          type: "phrase",
          speaker: curSpeaker,
          prosody: punctType === "?" ? "question" : (punctType === "!" ? "exclamation" : "statement"),
          words: curWords
        });
        curWords = [];
      }
      if (punctType || customPause) {
        items.push({
          type: "pause",
          speaker: curSpeaker,
          punct: punctType || "custom",
          duration: customPause || null
        });
      }
    };

    while ((m = tokenRe.exec(masked)) !== null) {
      const tok = m[1];
      if (tok.startsWith("__TAG")) {
        const idx = parseInt(tok.slice(5, -2), 10);
        const orig = placeholders[idx];
        const inner = orig.slice(1, -1).trim().toLowerCase();
        if (SPEAKER_ALIASES[inner]) {
          if (allowSpeakerTags) {
            flushPhrase(null, null);
            curSpeaker = SPEAKER_ALIASES[inner];
          }
        } else if (inner.startsWith("pause:")) {
          const sec = parseFloat(inner.slice(6));
          if (Number.isFinite(sec) && sec > 0) {
            flushPhrase("custom", Math.min(10, sec));
          }
        }
        continue;
      }
      if (tok.startsWith("__PH")) {
        const idx = parseInt(tok.slice(4, -2), 10);
        const orig = placeholders[idx].slice(1, -1).trim();
        const phs = orig.split(/\s+/).map(parseArpa).filter(Boolean);
        if (phs.length) {
          curWords.push({ text: "/" + orig + "/", word: orig.toLowerCase(), emphasis: false, phonemes: phs });
        }
        continue;
      }
      if (tok.startsWith("\n")) {
        flushPhrase("newline", null);
        continue;
      }
      if (tok === "..." || tok === "." || tok === "?" || tok === "!" || tok === "," || tok === ";" || tok === ":") {
        flushPhrase(tok, null);
        continue;
      }
      // Word token
      let emphasis = false;
      let rawW = tok;
      if (rawW.startsWith("*") && rawW.endsWith("*")) {
        emphasis = true;
        rawW = rawW.slice(1, -1);
      } else if (rawW.length >= 2 && rawW === rawW.toUpperCase() && /[A-Z]/.test(rawW)) {
        emphasis = true;
      }
      const lower = rawW.toLowerCase();
      const phs = wordToPhonemes(lower);
      if (phs.length) {
        // Context-aware function word tuning ("the" before vowel -> DH IY; "to" unstressed -> T AH/T UW)
        curWords.push({ text: rawW, word: lower, emphasis, phonemes: phs });
      }
    }
    flushPhrase(null, null);

    // Post-pass: natural English connected-speech reductions
    // - "the" before a vowel-initial word -> DH IY0 (matches Mario's "the enclosed")
    // - "to" inside a phrase (non-final, unemphasized) -> T AH0 (matches Mario's "to invite", "to find", "to get")
    for (const item of items) {
      if (item.type !== "phrase") continue;
      for (let i = 0; i < item.words.length - 1; i++) {
        const w = item.words[i];
        const nxt = item.words[i + 1];
        if (w.word === "the" && nxt.phonemes.length && VOWEL_SET.has(nxt.phonemes[0].ph)) {
          w.phonemes = [{ ph: "DH", st: 0 }, { ph: "IY", st: 0 }];
        } else if (w.word === "to" && !w.emphasis) {
          w.phonemes = [{ ph: "T", st: 0 }, { ph: "AH", st: 0 }];
        }
      }
    }

    return items;
  }

  function getRequiredSpeakers(rawText, defaultSpeaker, allowSpeakerTags) {
    const items = parseScript(rawText, defaultSpeaker, allowSpeakerTags);
    const set = new Set([defaultSpeaker || "mario"]);
    for (const it of items) {
      if (it.speaker) set.add(it.speaker);
    }
    return Array.from(set);
  }

  global.MarioG2P = {
    VOWEL_SET,
    SPEAKER_ALIASES,
    ensureDict,
    lookupExact,
    wordToPhonemes,
    parseScript,
    getRequiredSpeakers,
    getDictSize: () => { ensureDict(); return dictMap ? dictMap.size : 0; }
  };
})(window);
