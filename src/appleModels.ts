// Apple model identifier -> marketing name. Derived from Apple's published model lists, not read from
// ITAM/DEX (which stores only "iMac (iMac16,2)"). Ranges mean the identifier spans more than one release.
const NAMES: Record<string, string> = {
  "Mac14,2": "MacBook Air (M2, 2022)", "Mac14,7": "MacBook Pro (13-inch, M2, 2022)",
  "MacBookAir7,2": "MacBook Air (13-inch, Early 2015/2017)",
  "MacBookPro8,1": "MacBook Pro (13-inch, Early/Late 2011)", "MacBookPro11,1": "MacBook Pro (13-inch, Late 2013/Mid 2014)",
  "MacBookPro11,3": "MacBook Pro (15-inch, Late 2013/Mid 2014)", "MacBookPro11,4": "MacBook Pro (15-inch, Mid 2015)",
  "MacBookPro12,1": "MacBook Pro (13-inch, Early 2015)", "MacBookPro13,1": "MacBook Pro (13-inch, Late 2016, Two Thunderbolt 3 ports)",
  "MacBookPro13,2": "MacBook Pro (13-inch, Late 2016, Four Thunderbolt 3 ports)", "MacBookPro14,1": "MacBook Pro (13-inch, 2017, Two Thunderbolt 3 ports)",
  "MacBookPro14,2": "MacBook Pro (13-inch, 2017, Four Thunderbolt 3 ports)", "MacBookPro15,1": "MacBook Pro (15-inch, 2018/2019)",
  "MacBookPro15,2": "MacBook Pro (13-inch, 2018/2019, Four Thunderbolt 3 ports)", "MacBookPro16,2": "MacBook Pro (13-inch, 2020, Four Thunderbolt 3 ports)",
  "MacBookPro18,1": "MacBook Pro (16-inch, 2021)", "MacPro5,1": "Mac Pro (Mid 2010/Mid 2012)",
  "Macmini7,1": "Mac mini (Late 2014)", "Macmini8,1": "Mac mini (2018)", "Macmini9,1": "Mac mini (M1, 2020)",
  "iMac12,1": "iMac (21.5-inch, Mid 2011)", "iMac12,2": "iMac (27-inch, Mid 2011)", "iMac13,2": "iMac (27-inch, Late 2012)",
  "iMac14,1": "iMac (21.5-inch, Late 2013)", "iMac14,2": "iMac (27-inch, Late 2013)", "iMac16,2": "iMac (21.5-inch, Late 2015)",
  "iMac18,2": "iMac (Retina 4K, 21.5-inch, 2017)", "iMac18,3": "iMac (Retina 5K, 27-inch, 2017)",
  "iMac19,1": "iMac (Retina 5K, 27-inch, 2019)", "iMac19,2": "iMac (Retina 4K, 21.5-inch, 2019)",
};

/** Accepts "iMac16,2" or ITAM's "iMac (iMac16,2)"; "" when the identifier isn't in the table. */
export function modelName(raw: unknown): string {
  const id = /[A-Za-z]+\d+,\d+/.exec(String(raw ?? ""))?.[0];
  return (id && NAMES[id]) || "";
}
