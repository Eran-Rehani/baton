// Pictures as Baton sees them, and what there is to choose. Shared with the interface; no runtime imports here.

/** new: from words alone. edit: one is changed as the words say. again: the same request once more. vary: a little different. own: the owner's. */
export type How = "new" | "edit" | "again" | "vary" | "own";
/**
 * wait: others are before it. work: the PC is at it. ask: the owner has to decide something. lost: the way to the PC broke off, the PC goes on.
 */
export type State = "wait" | "work" | "ask" | "lost" | "ok" | "err" | "stop";
/** A picture that belongs to a session. It never stands in the conversation that agents, hand-offs and the search read. */
export interface Picture {
  /** Also the name of its job on the PC, chosen here, so that it can be asked for whatever happens in between. */ id: string;
  /** Its number in the session. */ n: number;
  at: number;
  how: How;
  /** What was asked for. */ text: string;
  /** The picture that it was made from. */ from?: number;
  /** The picture whose request it repeats. */ same?: number;
  model?: string;
  shape?: Shape;
  style?: string;
  strength?: number;
  seed?: number;
  w?: number;
  h?: number;
  state: State;
  /** What one waits for, or what went wrong, in words. */ say?: string;
  /** What is done already, in words. */ done?: string[];
  /** Step 5 of 8. */ step?: [number, number];
  /** How long the PC took. */ ms?: number;
  /** The agent that has asked for it, by name. */ by?: string;
  /** What that agent got by the owner's word: it has seen it, or the file lies at this path of the project. */ shown?: true;
  put?: string;
  /** The job has gone to the PC. */ sent?: number;
  /** Its files were deleted after the time that the owner has set. */ gone?: true;
}
export type Shape = "square" | "landscape" | "portrait" | "wide" | "tall";
/** About one megapixel each: what the models were trained for. */
export const SHAPES: Record<Shape, { name: string; w: number; h: number }> = {
  square: { name: "Square", w: 1024, h: 1024 },
  landscape: { name: "Landscape", w: 1216, h: 832 },
  portrait: { name: "Portrait", w: 832, h: 1216 },
  wide: { name: "Wide", w: 1344, h: 768 },
  tall: { name: "Tall", w: 768, h: 1344 },
};
export interface PicModel {
  id: string;
  name: string;
  /** Makes pictures from words, or changes one. */ does: "make" | "change";
  note: string;
  /** Seconds for a picture of the usual size, once the model is loaded. */ sec: number;
  /** It has the styles below. */ styles?: true;
  /** It can also make pictures of four megapixels. */ large?: true;
}
export const MODELS: PicModel[] = [
  { id: "krea", name: "Krea 2", does: "make", note: "For looks and styles, about 10 s", sec: 10, styles: true, large: true },
  { id: "flux", name: "FLUX 3", does: "make", note: "Fast, and good at text in the picture, about 6 s", sec: 6 },
  { id: "fibo", name: "Fibo 2", does: "change", note: "About 7 s. Not for commercial use", sec: 7 },
  { id: "krea-edit", name: "Krea 2 Edit", does: "change", note: "About 28 s. Not for commercial use", sec: 28 },
];
export const modelOf = (id?: string) => MODELS.find((m) => m.id === id);
/** Krea's own styles. The words have to stand in the request as well. */
export const STYLES: { id: string; name: string; words: string }[] = [
  { id: "softwatercolor", name: "Watercolour", words: "art deco watercolor style" },
  { id: "darkbrush", name: "Ink wash", words: "monochrome ink wash style" },
  { id: "dotmatrix", name: "Stippling", words: "monochrome stippling style" },
  { id: "kidsdrawing", name: "Naive sketch", words: "naive expressive sketch style" },
  { id: "retroanime", name: "Retro anime", words: "purple retro anime style" },
  { id: "vintagetarot", name: "Vintage tarot", words: "vintage tarot style" },
  { id: "neondrip", name: "Neon", words: "textured abstract style" },
  { id: "rainywindow", name: "Rainy window", words: "rainy window style" },
  { id: "sunsetblur", name: "Motion blur", words: "ethereal motion blur style" },
];
export const styleOf = (id?: string) => STYLES.find((s) => s.id === id);

export interface PicPrefs {
  /** The usual model for a new picture, and the one that changes pictures. */ make: string;
  change: string;
  shape: Shape;
  /** Empty: none. */ style: string;
  /** Of a style, 0.3 to 1.2. */ strength: number;
  large: boolean;
  /** FLUX's own helper writes a few words out into a full description. */ helper: boolean;
  /** Minutes without a picture after which the server on the PC is ended. 0: when Baton quits. */ idle: number;
  /** Days after which pictures are deleted. 0: with their session. */ keep: number;
  /** Every finished picture is copied there as well. Empty: nowhere. */ folder: string;
  /** Agents may ask for pictures. */ agents: boolean;
  /** Pictures can be made from the phone. */ phone: boolean;
}
export const PIC_DEFAULTS: PicPrefs = {
  make: "krea",
  change: "fibo",
  shape: "square",
  style: "",
  strength: 0.8,
  large: false,
  helper: false,
  idle: 5,
  keep: 0,
  folder: "",
  agents: false,
  phone: true,
};
/** Longer requests are not understood better. */
export const LONGEST = 4000;
/** Is the PC still to do something for it? */
export const isOpen = (p: Picture) => p.state === "wait" || p.state === "work" || p.state === "lost";
