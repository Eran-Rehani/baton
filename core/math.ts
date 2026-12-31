// Formulas: how agents are asked to write them, how they are told from money and shell variables, and how they read where nothing is typeset.

/**
 * What agents are told that believe they write for a terminal. Claude Code says so to its model, which then writes ω_p² = … or puts formulas into
 * code: in three weeks one of 4,000 answers had any TeX. Always the same words, because they stand in front of the whole conversation in the cache.
 */
export const MATH_NOTE = [
  "Your replies are shown in Baton, an app that renders Markdown and typesets LaTeX math with KaTeX. It is not a terminal.",
  "So write the mathematics in your replies as LaTeX, not as Unicode or code: $...$ within a sentence, and $$...$$ on lines of its own for an equation that should stand out.",
  "In a table write \\lvert x \\rvert, because | ends the cell.",
  "Plain numbers with units, names from code and paths stay as they are.",
  "This is only about your replies. Files, code comments, commit messages and what you pass to tools keep the form that is usual there.",
].join(" ");

/** "$5 and $10" is money, "$HOME/$USER" are variables, "$v_0$" is math. Used with `mathy`. */
export const DOLLARS = /\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?![\dA-Za-z{])/;
/** Without a space inside, as in $n$, $f(x)$ or $10$, nothing else is written like this. With one there has to be a sign of mathematics. */
export const mathy = (t: string) =>
  /^\S+$|[\\^_=<>≤≥≈∈→]|^[A-Za-z]?\([^()]*\)$|[A-Za-z]\s*[+\-*/]\s*[A-Za-z0-9]|^\d+(\.\d+)?\s*[+\-*/×]/.test(t);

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

/** Every formula in a text, however it is marked, as plain words. `keep` can put them aside from what is done to the rest of the text. */
export const spoken = (s: string, keep = (f: string) => f) =>
  s
    .replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (_, a, b) => ` ${keep(formula(a ?? b))} `)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, f) => keep(formula(f)))
    .replace(new RegExp(DOLLARS, "g"), (all, f) => (mathy(f) ? keep(formula(f)) : all));
