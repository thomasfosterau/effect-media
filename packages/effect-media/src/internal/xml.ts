// A small, lenient XML reader for metadata packets. It takes one pass over the
// text, expands no entities beyond XML's own, and stops at the first tag it
// cannot make sense of, keeping what came before.
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import { scan } from "./scan.ts";

export interface Name {
  /** The namespace URI; empty for a name in none. */
  readonly namespace: string;
  readonly local: string;
}

export interface Attribute extends Name {
  readonly value: string;
}

export interface Element extends Name {
  readonly attributes: ReadonlyArray<Attribute>;
  readonly children: ReadonlyArray<Element>;
  /** The text directly inside, without that of the children. */
  readonly text: string;
}

type Scope = HashMap.HashMap<string, string>;

// An element whose end tag has not been read yet.
interface Open extends Element {
  readonly tag: string;
  readonly scope: Scope;
  readonly children: Array<Element>;
  text: string;
}

const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(lt|gt|amp|quot|apos));/gi;
const NAMED: HashMap.HashMap<string, string> = HashMap.make(
  ["lt", "<"],
  ["gt", ">"],
  ["amp", "&"],
  ["quot", '"'],
  ["apos", "'"],
);

const unescape = (text: string): string =>
  text.replace(ENTITY, (match: string, decimal?: string, hex?: string, named?: string) => {
    if (named !== undefined) {
      return Option.getOrElse(HashMap.get(NAMED, named), () => match);
    }
    const code = decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number(decimal);
    return code <= 0x10ffff ? globalThis.String.fromCodePoint(code) : match;
  });

const ATTRIBUTE = /\s([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const TAG_NAME = /^[^\s/>]+/;

// Where a tag ends: the first `>` outside quotes.
const TAG_END = /[>"']/g;
const tagEnd = (xml: string, start: number): Option.Option<number> =>
  scan(start, (at) => {
    TAG_END.lastIndex = at;
    const found = TAG_END.exec(xml);
    if (found === null) {
      return Option.none();
    }
    if (found[0] === ">") {
      return Option.some(found.index);
    }
    const close = xml.indexOf(found[0], found.index + 1);
    return close === -1 ? Option.none() : close + 1;
  });

const resolve = (scope: Scope, qualified: string): Name => {
  const colon = qualified.indexOf(":");
  const [prefix, local] =
    colon === -1 ? ["", qualified] : [qualified.slice(0, colon), qualified.slice(colon + 1)];
  return {
    local,
    namespace: Option.getOrElse(HashMap.get(scope, prefix), () => ""),
  };
};

const open = (tag: string, source: string, outer: Scope): Open => {
  const pairs = Array.map(
    globalThis.Array.from(source.matchAll(ATTRIBUTE)),
    ([, name = "", double, single]) => ({ name, value: unescape(double ?? single ?? "") }),
  );
  const scope = Array.reduce(pairs, outer, (current, { name, value }) =>
    name === "xmlns"
      ? HashMap.set(current, "", value)
      : name.startsWith("xmlns:")
        ? HashMap.set(current, name.slice("xmlns:".length), value)
        : current,
  );
  const attributes = pairs
    .filter(({ name }) => name !== "xmlns" && !name.startsWith("xmlns:"))
    .map(({ name, value }) => {
      const { namespace, local } = resolve(scope, name);
      // Unlike an element, an attribute without a prefix is in no namespace.
      return { namespace: name.includes(":") ? namespace : "", local, value };
    });
  return { ...resolve(scope, tag), tag, scope, attributes, children: [], text: "" };
};

/** Reads a document's elements, as the children of a nameless root. */
export const parse = (xml: string): Element => {
  const root: Open = {
    namespace: "",
    local: "",
    tag: "",
    scope: HashMap.make(["xml", XML_NAMESPACE]),
    attributes: [],
    children: [],
    text: "",
  };
  const stack: Array<Open> = [];
  const innermost = (): Open => stack.at(-1) ?? root;

  // The offset after a section that `close` ends, or the end of the scan.
  const skip = (from: number, close: string): number | Option.Option<never> => {
    const end = xml.indexOf(close, from);
    return end === -1 ? Option.none() : end + close.length;
  };

  const readTag = (at: number, end: number): number | Option.Option<never> => {
    const source = xml.slice(at + 1, end);
    if (source.startsWith("/")) {
      return stack.pop()?.tag === source.slice(1).trim() ? end + 1 : Option.none();
    }
    const tag = TAG_NAME.exec(source);
    if (tag === null) {
      return Option.none();
    }
    const element = open(tag[0], source.slice(tag[0].length), innermost().scope);
    innermost().children.push(element);
    if (!source.endsWith("/")) {
      stack.push(element);
    }
    return end + 1;
  };

  const readMarkup = (at: number): number | Option.Option<never> => {
    if (xml.startsWith("<!--", at)) {
      return skip(at + 4, "-->");
    }
    if (xml.startsWith("<![CDATA[", at)) {
      const end = xml.indexOf("]]>", at);
      if (end === -1) {
        return Option.none();
      }
      innermost().text += xml.slice(at + "<![CDATA[".length, end);
      return end + 3;
    }
    if (xml.startsWith("<?", at)) {
      return skip(at + 2, "?>");
    }
    return Option.match(tagEnd(xml, at + 1), {
      onNone: () => Option.none(),
      // A document type declares nothing that metadata needs.
      onSome: (close) => (xml.startsWith("<!", at) ? close + 1 : readTag(at, close)),
    });
  };

  scan<never>(0, (at) => {
    if (at >= xml.length) {
      return Option.none();
    }
    if (xml[at] === "<") {
      return readMarkup(at);
    }
    const next = xml.indexOf("<", at);
    const end = next === -1 ? xml.length : next;
    innermost().text += unescape(xml.slice(at, end));
    return end;
  });
  return root;
};
