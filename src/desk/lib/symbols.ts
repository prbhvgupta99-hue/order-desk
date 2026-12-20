/** The fixed list of Symbols, with the company name the page shows and the starting Last Price in cents. */
export const SYMBOLS = [
  { symbol: "AAPL", name: "Apple", startPrice: 19_000 },
  { symbol: "MSFT", name: "Microsoft", startPrice: 41_000 },
  { symbol: "NVDA", name: "Nvidia", startPrice: 12_000 },
  { symbol: "KO", name: "Coca-Cola", startPrice: 6_000 },
  { symbol: "F", name: "Ford", startPrice: 1_000 },
] as const;
