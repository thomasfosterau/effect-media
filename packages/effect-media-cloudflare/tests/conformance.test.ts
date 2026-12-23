import { suite } from "@thomasfosterau/effect-media-conformance";
import * as CloudflareImagesBackend from "../src/CloudflareImagesBackend.ts";
import * as Binding from "./binding.ts";

suite("cloudflare-images", CloudflareImagesBackend.layer(Binding.make().binding), "refused");
