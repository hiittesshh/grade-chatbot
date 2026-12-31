import { z } from "zod";
import { S4Error, takeTurn } from "@/lib/stage4/engine";
import { MAX_IMAGE_BYTES, sniffImage } from "@/lib/stage4/images";
import type { ImageKind } from "@/lib/stage4/post-step";

const jsonBody = z.object({ text: z.string() });
const STATUS = { not_found: 404, ended: 409, empty: 400, too_long: 413, busy: 429, bad_image: 415, time_up: 409 } as const;

/** Accepts JSON {text} or multipart/form-data with `text` and an optional `image` file (PNG/JPEG/WebP, max 8 MB); `kind` says if it is the post or the prompt screenshot. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    let text = "";
    let image: { bytes: Uint8Array; mime: NonNullable<ReturnType<typeof sniffImage>>; kind?: ImageKind } | undefined;
    if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const form = await request.formData().catch(() => null);
      if (!form) return Response.json({ error: "Bad form data" }, { status: 400 });
      text = String(form.get("text") ?? "");
      const file = form.get("image");
      if (file instanceof File && file.size > 0) {
        if (file.size > MAX_IMAGE_BYTES) throw new S4Error("bad_image", "That image is over 8 MB.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        const mime = sniffImage(bytes);
        if (!mime) throw new S4Error("bad_image", "Please attach a PNG, JPEG or WebP image.");
        const kind = form.get("kind");
        image = { bytes, mime, kind: kind === "post" || kind === "prompt" ? kind : undefined };
      }
    } else {
      const parsed = jsonBody.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return Response.json({ error: "Missing message text" }, { status: 400 });
      text = parsed.data.text;
    }
    return Response.json(await takeTurn(id, text, image));
  } catch (e) {
    if (e instanceof S4Error) return Response.json({ error: e.message, code: e.code }, { status: STATUS[e.code] });
    throw e;
  }
}
