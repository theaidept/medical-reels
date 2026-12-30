import type { Word } from "./types";

export const EMOJIS = ["❤️", "🫀", "🩸", "🧠", "🫁", "🦷", "🦴", "👁️", "👂", "💪", "🤰", "👶", "🦠", "💊", "💉", "🩺", "🩹", "🔬", "🧬", "🏥", "🚑", "🌡️", "🤧", "😷", "😴", "🤕", "🤢", "😮", "🏃", "🧘", "🍎", "🥦", "🧂", "🍬", "☕", "🍷", "🚭", "💧", "☀️", "⏰", "📈", "📉", "⚠️", "✅", "❌", "❓", "💡", "👉"];
const RULES: [RegExp, string][] = [
  [/^(heart|cardi|angina)/, "❤️"], [/^(blood|haemo|hemo|an(a)?emia|artery|arteries|vein)/, "🩸"], [/^(brain|neuro|memory|migraine|stroke)/, "🧠"],
  [/^(lung|breath|asthma|oxygen|inhal)/, "🫁"], [/^(tooth|teeth|dent|enamel|gum|cavit)/, "🦷"], [/^(bone|osteo|fractur|joint|arthrit)/, "🦴"], [/^(eye|vision|retina|cataract|glaucoma)/, "👁️"],
  [/^(ear|ears|hearing)$/, "👂"], [/^(muscle|strength)/, "💪"], [/^pregnan/, "🤰"], [/^(baby|babies|infant|newborn)/, "👶"], [/^(virus|viral|bacteri|germ|infect)/, "🦠"],
  [/^(pill|tablet|medicine|medication|drug|statin|antibiotic|ibuprofen|paracetamol|metformin|atorvastatin)/, "💊"], [/^(vaccin|inject|insulin|jab)/, "💉"], [/^(doctor|gp|physician|pharmacist|nurse)/, "🩺"],
  [/^(wound|cut|bandage)s?$/, "🩹"], [/^(test|lab|biops)/, "🔬"], [/^(gene|dna|genetic)/, "🧬"], [/^hospital/, "🏥"], [/^(emergency|ambulance)/, "🚑"], [/^(fever|temperature)/, "🌡️"],
  [/^(sleep|insomnia|tired)/, "😴"], [/^(pain|hurt|headache)/, "🤕"], [/^(nausea|vomit)/, "🤢"], [/^(exercise|walk|running|active)/, "🏃"], [/^(stress|relax)/, "🧘"],
  [/^(diet|fruit|healthy)/, "🍎"], [/^(vegetable|fibre|fiber)/, "🥦"], [/^salt/, "🧂"], [/^(sugar|glucose|diabet)/, "🍬"], [/^(coffee|caffeine)/, "☕"], [/^alcohol/, "🍷"], [/^smok/, "🚭"],
  [/^(water|hydrat)/, "💧"], [/^(sun|vitamin)/, "☀️"], [/^(warning|danger|risk)/, "⚠️"],
];
/** Adds a fitting emoji to clear medical words, at least 3 seconds apart. Never replaces one the customer chose. */
export const addEmojis = (words: Word[]): Word[] => {
  const taken = words.filter((w) => w.emoji && !w.cut).map((w) => w.start);
  let last = "";
  return words.map((w) => {
    if (w.emoji) last = w.emoji;
    if (w.cut || w.emoji || taken.some((t) => Math.abs(t - w.start) < 3)) return w;
    const emoji = RULES.find(([r]) => r.test(w.text.toLowerCase().replace(/[^\p{L}]/gu, "")))?.[1];
    if (!emoji || emoji === last) return w;
    taken.push(w.start);
    last = emoji;
    return { ...w, emoji };
  });
};
