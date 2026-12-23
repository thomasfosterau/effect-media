/**
 * Reads XMP metadata: the ratings, keywords, titles and descriptions that photo
 * editors store in an image, or in a sidecar file beside it. Reading is
 * lenient: a property that cannot be understood is skipped. To remove XMP, see
 * `Exif.strip` and `Exif.stripLocation`.
 */
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as String from "effect/String";
import { decodeText } from "./internal/bytes.ts";
import * as Containers from "./internal/containers.ts";
import * as Xml from "./internal/xml.ts";

/** One value of a property. */
export interface Item {
  readonly text: string;
  /** The language of a translated text, such as `en-AU`, or `x-default`. */
  readonly language: Option.Option<string>;
}

/** A property holding text or a list of texts. */
export interface Property {
  /** The namespace URI; the packet's own prefixes are not kept. */
  readonly namespace: string;
  readonly name: string;
  readonly values: ReadonlyArray<Item>;
}

/**
 * The properties of an XMP packet, in order. Structured ones, such as an edit
 * history, are left out.
 */
export class Xmp extends Data.Class<{ readonly properties: ReadonlyArray<Property> }> {}

/** URIs of commonly used namespaces, for {@link get}. */
export const Namespace = {
  /** Dublin Core: `title`, `description`, `creator`, `subject`, `rights`. */
  dc: "http://purl.org/dc/elements/1.1/",
  /** `Rating`, `Label`, `CreateDate`, `ModifyDate`, `CreatorTool`. */
  xmp: "http://ns.adobe.com/xap/1.0/",
  /** `DateCreated`, `City`, `State`, `Country`, `Headline`. */
  photoshop: "http://ns.adobe.com/photoshop/1.0/",
  /** EXIF tags that an editor copied into XMP, by tag name. */
  exif: "http://ns.adobe.com/exif/1.0/",
  /** `hierarchicalSubject`: keywords as paths, such as `Places|Sydney`. */
  lightroom: "http://ns.adobe.com/lightroom/1.0/",
} as const;

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XML = "http://www.w3.org/XML/1998/namespace";

const isNamed =
  (namespace: string, ...locals: ReadonlyArray<string>) =>
  (self: Xml.Name): boolean =>
    self.namespace === namespace && Array.contains(locals, self.local);

const item = (element: Xml.Element): Item => ({
  text: element.text.trim(),
  language: Option.map(
    Array.findFirst(element.attributes, isNamed(XML, "lang")),
    ({ value }) => value,
  ),
});

const isLeaf = (element: Xml.Element): boolean => Array.isReadonlyArrayEmpty(element.children);

const nonEmpty = (items: ReadonlyArray<Item>): ReadonlyArray<Item> =>
  Array.filter(items, ({ text }) => String.isNonEmpty(text));

// A property's texts: its own, a link's target, or those of its list.
const values = (element: Xml.Element): ReadonlyArray<Item> => {
  if (isLeaf(element)) {
    const link = Array.findFirst(element.attributes, isNamed(RDF, "resource"));
    return nonEmpty([
      Option.match(link, {
        onNone: () => item(element),
        onSome: ({ value }) => ({ text: value, language: Option.none() }),
      }),
    ]);
  }
  return Array.findFirst(element.children, isNamed(RDF, "Bag", "Seq", "Alt")).pipe(
    Option.map(({ children }) => Array.filter(children, isNamed(RDF, "li"))),
    Option.map((items) => nonEmpty(Array.map(Array.filter(items, isLeaf), item))),
    Option.getOrElse(() => []),
  );
};

const isMetadata = ({ namespace }: Xml.Name): boolean =>
  String.isNonEmpty(namespace) && namespace !== RDF && namespace !== XML;

// Editors write a simple property as an element or as an attribute.
const propertiesOf = (description: Xml.Element): ReadonlyArray<Property> =>
  Array.appendAll(
    Array.map(Array.filter(description.attributes, isMetadata), ({ namespace, local, value }) => ({
      namespace,
      name: local,
      values: nonEmpty([{ text: value.trim(), language: Option.none() }]),
    })),
    Array.map(Array.filter(description.children, isMetadata), (element) => ({
      namespace: element.namespace,
      name: element.local,
      values: values(element),
    })),
  );

/** Reads an XMP packet, or a whole sidecar file (`.xmp`), in UTF-8. */
export const fromPacket = (bytes: Uint8Array): Option.Option<Xmp> => {
  const root = Xml.parse(decodeText(bytes));
  const isRdf = isNamed(RDF, "RDF");
  // The `x:xmpmeta` wrapper is optional.
  const rdf = Option.orElse(Array.findFirst(root.children, isRdf), () =>
    Array.findFirst(
      Array.flatMap(root.children, ({ children }) => children),
      isRdf,
    ),
  );
  return Option.map(
    rdf,
    ({ children }) =>
      new Xmp({
        properties: Array.filter(
          Array.flatMap(Array.filter(children, isNamed(RDF, "Description")), propertiesOf),
          (property) => Array.isReadonlyArrayNonEmpty(property.values),
        ),
      }),
  );
};

/**
 * Finds and reads the XMP packet in an image file: JPEG, PNG, WebP, TIFF (and
 * the RAW formats built on it), HEIF, AVIF or JPEG XL. `None` when it has none,
 * or only a compressed one. A JPEG's extended XMP, which holds what a 64 KB
 * packet cannot, is not read.
 */
export const read = (bytes: Uint8Array): Option.Option<Xmp> =>
  Option.flatMap(Option.flatten(Containers.find(bytes).xmp), fromPacket);

/** A property's values, by namespace URI and name; empty when there is none. */
export const get = (self: Xmp, namespace: string, name: string): ReadonlyArray<Item> =>
  Option.match(
    Array.findFirst(
      self.properties,
      (property) => property.namespace === namespace && property.name === name,
    ),
    { onNone: () => [], onSome: (property) => property.values },
  );

const texts = (self: Xmp, namespace: string, name: string): ReadonlyArray<string> =>
  Array.map(get(self, namespace, name), ({ text }) => text);

// The default language of a translated text, or else the first.
const inDefaultLanguage = (self: Xmp, name: string): Option.Option<string> => {
  const items = get(self, Namespace.dc, name);
  return Option.map(
    Option.orElse(
      Array.findFirst(items, ({ language }) => Option.contains(language, "x-default")),
      () => Array.head(items),
    ),
    ({ text }) => text,
  );
};

/** The title, in its default language. {@link get} gives the translations. */
export const title = (self: Xmp): Option.Option<string> => inDefaultLanguage(self, "title");

/** The description or caption, in its default language. */
export const description = (self: Xmp): Option.Option<string> =>
  inDefaultLanguage(self, "description");

/** The people who made the image, the main one first. */
export const creators = (self: Xmp): ReadonlyArray<string> => texts(self, Namespace.dc, "creator");

/** The keywords or tags, without any hierarchy. */
export const keywords = (self: Xmp): ReadonlyArray<string> => texts(self, Namespace.dc, "subject");

/** The star rating, from 1 to 5; 0 for none given, and -1 for a rejected image. */
export const rating = (self: Xmp): Option.Option<number> =>
  Array.head(texts(self, Namespace.xmp, "Rating")).pipe(
    Option.map(Number),
    Option.filter((stars) => stars >= -1 && stars <= 5),
  );
