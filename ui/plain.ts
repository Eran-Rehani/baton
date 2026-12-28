// An answer as one line of plain words, for the places where there is room for a glance only: rows, cards, the preview in the search.

const pairs = (s: string) => new Map(s.split("  ").map((x) => x.split(" ") as [string, string])),
  /** What belongs to the word after it: Δt, ∂x. */ LETTER = pairs(
    "alpha α  beta β  gamma γ  delta δ  epsilon ε  varepsilon ε  zeta ζ  eta η  theta θ  vartheta ϑ  iota ι  kappa κ  lambda λ  mu μ  nu ν  xi ξ  " +
      "pi π  rho ρ  sigma σ  tau τ  upsilon υ  phi φ  varphi φ  chi χ  psi ψ  omega ω  Gamma Γ  Delta Δ  Theta Θ  Lambda Λ  Xi Ξ  Pi Π  Sigma Σ  " +
      "Phi Φ  Psi Ψ  Omega Ω  partial ∂  nabla ∇  sqrt √  hbar ħ  ell ℓ",
  ),
  SIGN = pairs(
    "times ×  cdot ·  pm ±  mp ∓  approx ≈  simeq ≃  sim ~  neq ≠  ne ≠  leq ≤  le ≤  geq ≥  ge ≥  lesssim ≲  gtrsim ≳  ll ≪  gg ≫  propto ∝  to →  " +
      "rightarrow →  Rightarrow ⇒  infty ∞  sum Σ  int ∫  degree °  circ °  ldots …  dots …  cdots …  in ∈  equiv ≡  odot ⊙  parallel ∥  perp ⊥  " +
      "langle ⟨  rangle ⟩",
  ),
  UP = "⁰¹²³⁴⁵⁶⁷⁸⁹",
  DOWN = "₀₁₂₃₄₅₆₇₈₉";
/** Small digits where there are some, otherwise as one types it: 10⁻⁴, v₀, v_max. */
const small = (s: string, digits: string, mark: string) =>
  /^[-+]?\d+$/.test(s) && (digits === UP || /^\d+$/.test(s))
    ? [...s].map((c) => (c === "-" ? "⁻" : c === "+" ? "⁺" : digits[+c])).join("")
    : mark + s;
/** A formula as one would write it in a message: Δt = 0.04 instead of \Delta t = 0.04. */
export function formula(s: string) {
  s = s
    .replace(/\\(?:left|right|displaystyle)(?![A-Za-z])/g, "")
    .replace(/\\(?:q?quad(?![A-Za-z])|[,;:! ])/g, " ")
    .replace(/\\([A-Za-z]+)( ?)(?=(.?))/g, (all, w: string, gap: string, next: string) =>
      LETTER.has(w) ? LETTER.get(w)! + (/[A-Za-z]/.test(next) ? "" : gap) : SIGN.has(w) ? SIGN.get(w)! + gap : all,
    );
  // From the inside out, because fractions hold indices, and the other way round.
  for (let i = 0; i < 4; i++)
    s = s
      .replace(/\\(?:text|math[a-z]+|rm|bf|vec|hat|bar|tilde|operatorname)\s*\{([^{}]*)\}/g, "$1")
      .replace(/\^(?:\{([^{}]*)\}|([^\s{\\]))/g, (_, a, b) => small((a ?? b).trim(), UP, "^"))
      .replace(/_(?:\{([^{}]*)\}|([^\s{\\]))/g, (_, a, b) => small((a ?? b).trim(), DOWN, "_"))
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1/$2");
  return s
    .replace(/[{}\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Marked text as plain words on one line. Tables and blocks of code are left out: without their columns they say nothing. */
export function strip(s: string) {
  const code: string[] = [],
    keep = (c: string) => `\u0001${code.push(c) - 1}\u0001`;
  return (
    s
      .replace(/```[\s\S]*?(?:```|$)/g, " ")
      .replace(/^[ \t]*\|.*$|^[ \t]*[-:|][-:| \t]{2,}$/gm, " ")
      .replace(/(`+)([^`]+)\1/g, (_, __, c) => keep(c))
      .replace(/\$\$([\s\S]*?)\$\$/g, (_, f) => ` ${keep(formula(f))} `)
      .replace(/\$(?=[^\s$])([^$\n]*[^\s$\\])\$(?!\d)/g, (_, f) => keep(formula(f)))
      .replace(/!?\[([^\]\n]*)\]\([^()\s]*\)/g, "$1")
      .replace(/<\/?(?:br|b|i|u|p|a|em|strong|sub|sup|kbd|code|span|div|details|summary|hr|img)(?:\s[^<>\n]*)?\/?>/gi, " ")
      // A title and the points of a list stand apart from what follows them.
      .replace(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t#]*$/gm, "$1 · ")
      .replace(/^[ \t]*>[ \t]?/gm, "")
      .replace(/(^|\n)[ \t]*[-*+][ \t]+(?:\[[ xX]\][ \t]+)?/g, " · ")
      // Emphasis stands around words. In the middle of a name, as in test_cfl.py, the same signs belong to it.
      .replace(/(\*{1,3}|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
      .replace(/(^|[\s([{"'“‘])(_{1,3})(?=\S)([^\n]*?\S)\2(?=$|[\s)\]}"'”’.,;:!?…])/gm, "$1$3")
      .replace(/`/g, "")
      .replace(/\u0001(\d+)\u0001/g, (_, i) => code[+i] ?? "")
      .replace(/\s+/g, " ")
      .replace(/([.:!?…]|^)(?: ·)+ /g, "$1 ")
      .replace(/(?: ·)+(?= · |$)|(?: ·)+ ?$/g, "")
      .replace(/ ([.,;:!?])(?= |$)/g, "$1")
      .trim()
  );
}
