// Approved background images, by key.
//
// The server sends only a key (e.g. "premium"). This list decides which image,
// if any, that key means. A key that is not listed here draws no background,
// so neither the server nor the AI can make a widget load an arbitrary picture.
//
// To use your own pictures: replace the files in public/backgrounds/ keeping the
// same names, or add a new entry here and send its key from the server.

export interface Background {
  src: string;
  /** Plain-language description, shown in Explain mode. */
  label: string;
}

export const BACKGROUNDS: Record<string, Background> = {
  savings: {src: '/backgrounds/savings.jpg', label: 'Moving money between your own accounts'},
  payee: {src: '/backgrounds/payee.jpg', label: 'Sending money to a saved payee'},
  premium: {src: '/backgrounds/premium.jpg', label: 'High-value transfer ($1,000 or more)'},
};

export const backgroundFor = (key: string | undefined): Background | undefined => (key ? BACKGROUNDS[key] : undefined);
