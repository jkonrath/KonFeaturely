import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { parse } from "yaml";

// Contract checks: validate real responses against openapi/konfeaturely.yaml.
// OpenAPI 3.1 schemas are JSON Schema 2020-12, so Ajv can check them directly.

const SPEC_ID = "konfeaturely";
const spec = parse(readFileSync(new URL("../openapi/konfeaturely.yaml", import.meta.url), "utf8"));

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, SPEC_ID);

function escapePointer(segment: string) {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function resolve(node: { $ref?: string }) {
  if (!node.$ref) return node;
  return node.$ref
    .replace(/^#\//, "")
    .split("/")
    .reduce((obj: any, key) => obj[key.replace(/~1/g, "/").replace(/~0/g, "~")], spec);
}

/**
 * Checks a response against the spec for that operation and status.
 * Returns a list of problems; an empty list means the response matches.
 */
export async function checkResponse(specPath: string, method: string, res: Response): Promise<string[]> {
  const operation = spec.paths?.[specPath]?.[method.toLowerCase()];
  if (!operation) return [`The spec has no ${method.toUpperCase()} ${specPath}.`];

  const status = String(res.status);
  const responseSpec = operation.responses?.[status];
  if (!responseSpec) return [`The spec doesn't document a ${status} for ${method.toUpperCase()} ${specPath}.`];

  const response = resolve(responseSpec);
  const media = response.content?.["application/json"];
  if (!media) {
    const text = await res.text();
    return text ? [`Expected an empty body, got: ${text}`] : [];
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return [`Expected JSON, got content-type "${contentType}".`];

  // Point at the schema inside the spec, so $refs resolve against the whole document.
  const pointer = responseSpec.$ref
    ? responseSpec.$ref.replace(/^#/, "") + "/content/application~1json/schema"
    : ["", "paths", specPath, method.toLowerCase(), "responses", status, "content", "application/json", "schema"]
        .map(escapePointer)
        .join("/");
  const validate = ajv.getSchema(`${SPEC_ID}#${pointer}`);
  if (!validate) return [`Couldn't find the schema at ${pointer}.`];

  const body = await res.json();
  if (validate(body)) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath || "(body)"} ${e.message}`);
}
