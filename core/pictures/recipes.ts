// The workflows for ComfyUI: which model files, which steps. They were tried by hand on the owner's PC on 25 Dec 2026 and are changed only with
// care; the numbers in them belong to the models. What is not tried yet says so.
import HELPER from "./helper.txt" with { type: "text" };
import { SHAPES, modelOf, styleOf, type Picture, type Shape } from "./kinds.ts";

type Node = { class_type: string; inputs: Record<string, unknown> };
export type Workflow = Record<string, Node>;
export interface Recipe {
  flow: Workflow;
  /** The step that paints. Its progress is what one waits for. */ paints: string;
  /** The picture that comes out has this size, as far as that is known. */ w?: number;
  h?: number;
}
export interface Order {
  id: string;
  model: string;
  text: string;
  seed: number;
  w: number;
  h: number;
  style?: string;
  strength?: number;
  helper?: boolean;
  /** The name of the picture that it starts from, as it lies on the PC. */ source?: string;
  /** new: from nothing. edit: as the words say. vary: from the picture, but only a part of the way. */ how: "new" | "edit" | "vary";
}
const node = (class_type: string, inputs: Record<string, unknown>): Node => ({ class_type, inputs });
const EYES = "qwen3vl_4b_int8_convrot.safetensors",
  /** How far a variation goes away from its picture. NOT TRIED YET on the PC. */ FAR = 0.62;
/** In the output folder of ComfyUI everything of Baton lies in a folder of its own, under the name of its job. */
export const PLACE = "baton";
const save = (id: string, from: string) => node("SaveImage", { images: [from, 0], filename_prefix: `${PLACE}/${id}` });
const sampler = (x: Record<string, unknown>) =>
  node("KSampler", { steps: 8, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1, ...x });

function krea(o: Order): Recipe {
  const s = styleOf(o.style),
    f: Workflow = {
      1: node("UNETLoader", { unet_name: "krea2_turbo_int8_convrot.safetensors", weight_dtype: "default" }),
      2: node("CLIPLoader", { clip_name: EYES, type: "krea2", device: "default" }),
      3: node("VAELoader", { vae_name: "qwen_image_vae.safetensors" }),
      4: node("CLIPTextEncode", { clip: ["2", 0], text: s ? `${o.text.trim().replace(/[.,;\s]+$/, "")}, ${s.words}` : o.text }),
      5: node("ConditioningZeroOut", { conditioning: ["4", 0] }),
      6: node("EmptyLatentImage", { width: o.w, height: o.h, batch_size: 1 }),
      7: sampler({ model: [s ? "10" : "1", 0], positive: ["4", 0], negative: ["5", 0], latent_image: ["6", 0], seed: o.seed }),
      8: node("VAEDecode", { samples: ["7", 0], vae: ["3", 0] }),
      9: save(o.id, "8"),
    };
  if (s)
    f[10] = node("LoraLoaderModelOnly", { model: ["1", 0], lora_name: `krea2_${s.id}.safetensors`, strength_model: o.strength ?? 0.8 });
  return from(o, { flow: f, paints: "7", w: o.w, h: o.h });
}
/** The ratio in small numbers, as the helper of FLUX wants to have it. */
const ratio = (w: number, h: number) => {
  const known: Record<Shape, string> = { square: "1:1", landscape: "3:2", portrait: "2:3", wide: "16:9", tall: "9:16" };
  const s = (Object.keys(SHAPES) as Shape[]).find((k) => Math.abs(SHAPES[k].w / SHAPES[k].h - w / h) < 0.01);
  return s ? known[s] : `${w}:${h}`;
};
function flux(o: Order): Recipe {
  const f: Workflow = {
    1: node("UNETLoader", { unet_name: "flux3-image-klein-int8-convrot.safetensors", weight_dtype: "default" }),
    2: node("CLIPLoader", { clip_name: EYES, type: "flux3", device: "default" }),
    3: node("VAELoader", { vae_name: "flux2-vae.safetensors" }),
    4: node("CLIPTextEncode", { clip: ["2", 0], text: o.helper ? ["11", 0] : o.text }),
    5: node("CLIPTextEncode", { clip: ["2", 0], text: "" }),
    6: node("EmptyFlux2LatentImage", { width: o.w, height: o.h, batch_size: 1 }),
    7: sampler({
      ...{ model: ["1", 0], positive: ["4", 0], negative: ["5", 0], latent_image: ["6", 0], seed: o.seed },
      ...{ steps: 15, sampler_name: "er_sde" },
    }),
    8: node("VAEDecode", { samples: ["7", 0], vae: ["3", 0] }),
    9: save(o.id, "8"),
  };
  if (o.helper) {
    const mode = { temperature: 1.0, top_k: 1, top_p: 0.95, min_p: 0.0, repetition_penalty: 1.05, presence_penalty: 1.5, seed: 0 };
    f[12] = node("CLIPLoader", { clip_name: "qwen3.5_9b_flux3_prompt_upsampler_w4a8.safetensors", type: "flux3", device: "default" });
    f[11] = node("TextGenerateV2", {
      clip: ["12", 0],
      prompt: `TARGET CANVAS: ${ratio(o.w, o.h)}\n${o.text}`,
      max_length: 3584,
      sampling_mode: "on",
      ...Object.fromEntries(Object.entries(mode).map(([k, v]) => [`sampling_mode.${k}`, v])),
      ...{ thinking: false, use_default_template: true, mtp: "off", system_prompt: HELPER.trim() },
    });
  }
  return from(o, { flow: f, paints: "7", w: o.w, h: o.h });
}
/** A variation begins with the picture instead of with nothing, and is not painted over completely. */
function from(o: Order, r: Recipe): Recipe {
  if (o.how !== "vary" || !o.source) return r;
  r.flow[20] = node("LoadImage", { image: o.source });
  r.flow[6] = node("VAEEncode", { pixels: ["20", 0], vae: ["3", 0] });
  r.flow[7].inputs.denoise = FAR;
  return r;
}
const fibo = (o: Order): Recipe => ({
  paints: "5",
  flow: {
    1: node("UNETLoader", { unet_name: "fibo2_edit_turbo_int8_convrot.safetensors", weight_dtype: "default" }),
    2: node("CLIPLoader", { clip_name: EYES, type: "fibo2", device: "default" }),
    3: node("VAELoader", { vae_name: "flux2-vae.safetensors" }),
    4: node("TextEncodeFibo2", {
      ...{ clip: ["2", 0], prompt: o.text, negative_prompt: "", "images.image_1": ["10", 0], vae: ["3", 0] },
      ...{ width: 0, height: 0, batch_size: 1 },
    }),
    5: sampler({ model: ["1", 0], positive: ["4", 0], negative: ["4", 1], latent_image: ["4", 2], seed: o.seed, steps: 4 }),
    6: node("VAEDecode", { samples: ["5", 0], vae: ["3", 0] }),
    7: save(o.id, "6"),
    10: node("LoadImage", { image: o.source }),
  },
});
const kreaEdit = (o: Order): Recipe => {
  const says = (prompt: string) =>
    node("Krea2EditGroundedEncode", { clip: ["56", 0], prompt, image: ["72", 0], grounding_px: 768, system_prompt: "" });
  return {
    paints: "53",
    w: o.w,
    h: o.h,
    flow: {
      29: save(o.id, "54"),
      53: sampler({ model: ["79", 0], positive: ["84", 0], negative: ["85", 0], latent_image: ["82", 0], seed: o.seed }),
      54: node("VAEDecode", { samples: ["53", 0], vae: ["57", 0] }),
      55: node("UNETLoader", { unet_name: "krea2_turbo_int8_convrot.safetensors", weight_dtype: "default" }),
      56: node("CLIPLoader", { clip_name: EYES, type: "krea2", device: "default" }),
      57: node("VAELoader", { vae_name: "qwen_image_vae.safetensors" }),
      71: node("LoraLoaderModelOnly", { model: ["55", 0], lora_name: "krea2_general_edit_v2_r128.safetensors", strength_model: 1.0 }),
      72: node("LoadImage", { image: o.source }),
      73: node("VAEEncode", { pixels: ["72", 0], vae: ["57", 0] }),
      79: node("Krea2EditModelPatch", {
        ...{ model: ["71", 0], source_latent: ["73", 0], ref_boost: 4.0, ref_boost_a: 1.0, fit_mode: "fit", vae: ["57", 0] },
        ...{ source_image: ["72", 0], target_latent: ["82", 0] },
      }),
      82: node("EmptySD3LatentImage", { width: o.w, height: o.h, batch_size: 1 }),
      84: says(o.text),
      85: says(""),
    },
  };
};
export function recipe(o: Order): Recipe {
  if (o.how !== "new" && !o.source) throw new Error("There is no picture to start from");
  switch (o.model) {
    case "krea":
      return krea(o);
    case "flux":
      return flux(o);
    case "fibo":
      return fibo(o);
    case "krea-edit":
      return kreaEdit(o);
  }
  throw new Error(`Unknown model: ${o.model}`);
}
/** What a variation asks for when nobody knows the words with which its picture was made. */
export const VARY = "Make a slight variation of this picture: the same subject, composition and style, with other details.";
/** The usual size of a shape, or four times as many pixels where the model can do that. */
export const sizeOf = (shape: Shape, model: string, large: boolean) => {
  const s = SHAPES[shape],
    x = large && modelOf(model)?.large ? 2 : 1;
  return { w: s.w * x, h: s.h * x };
};
/** The size in which a picture is sent to be changed: about a megapixel, in steps that every model takes. It is never made larger. */
export function fitting(w: number, h: number, max = 1_100_000): { w: number; h: number } {
  const k = Math.min(1, Math.sqrt(max / (w * h))),
    to = (x: number) => Math.max(64, Math.floor((x * k) / 16) * 16);
  return { w: to(w), h: to(h) };
}
/** The words behind a picture, from the first one it goes back to. */
export function story(list: Picture[], p: Picture): string {
  const l: string[] = [],
    had = new Set<number>();
  for (let x: Picture | undefined = p; x && !had.has(x.n); x = list.find((y) => y.n === x!.from)) {
    had.add(x.n);
    if (x.how !== "vary" && x.text.trim()) l.unshift(x.text.trim());
  }
  return l.join(". ").replace(/\.\. /g, ". ");
}
