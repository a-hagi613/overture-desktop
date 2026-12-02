/**
 * Overture's architecture lint rules, adapted to the desktop workspaces.
 *
 * Ported from Overture `0f52307d:tools/oxlint/architecture/index.ts`. Enabled here: no silence directives, the SPEC §7.0
 * rule that search geography is never hard-coded, and `no-raw-design-styles` (copied unchanged except its path
 * constants, which are `web/src` here instead of `src/web`).
 */

import { definePlugin, defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";
import { z } from "zod";

import { findOffScaleDesignToken } from "../../../scripts/design-scale-guard.ts";
import {
  findHardcodedGeography,
  isGeographyAllowedPath,
} from "../../../scripts/geography-guard.ts";

const disableDirectivePatterns = [
  /^oxlint-disable(?:-next-line|-line)?(?:\s|$)/u,
  /^oxlint-enable(?:\s|$)/u,
  /^eslint-disable(?:-next-line|-line)?(?:\s|$)/u,
  /^eslint-enable(?:\s|$)/u,
  /^@ts-ignore(?:\s|$)/u,
  /^@ts-nocheck(?:\s|$)/u,
];

function isDisableDirective(comment: { value: string }): boolean {
  const value = comment.value
    .replace(/^!/u, "")
    .replaceAll(/^\s*\*\s?/gmu, "")
    .trim();

  return disableDirectivePatterns.some((pattern) => pattern.test(value));
}

const noDisableDirectives = defineRule({
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Disallow oxlint-disable, eslint-disable, @ts-ignore and @ts-nocheck directives.",
    },
    messages: {
      forbidden:
        "Remove this disable directive. No rule may be silenced: fix the code, or ask the owner to change the rule.",
    },
  },
  create(context) {
    const source = context.sourceCode;

    return {
      "Program:exit"() {
        for (const comment of source.getAllComments()) {
          if (isDisableDirective(comment)) {
            context.report({ node: comment, messageId: "forbidden" });
          }
        }
      },
    };
  },
});

const noHardcodedGeography = defineRule({
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Disallow hard-coded country or city literals outside fixtures and tests: search geography is a user preference (SPEC §7.0).",
    },
    messages: {
      hardcoded:
        'Hard-coded place "{{term}}". Search geography is a user preference: read FreeHire place ids from the profile, or move a fixture into fixtures/ or tests/.',
    },
  },
  create(context) {
    const source = context.sourceCode;
    const allowed = isGeographyAllowedPath(context.filename);

    const report = (node: ESTree.Node, text: string) => {
      if (allowed) {
        return;
      }

      const geography = findHardcodedGeography(text);

      if (geography !== null) {
        context.report({
          node,
          messageId: "hardcoded",
          data: { term: geography.term },
        });
      }
    };

    return {
      Literal(node: ESTree.StringLiteral) {
        report(node, source.getText(node));
      },
      TemplateElement(node: ESTree.TemplateElement) {
        report(node, node.value.raw);
      },
    };
  },
});

function matchesAnyPath(filename: string, paths: string[]) {
  const normalized = filename.replaceAll("\\", "/");

  return paths.some((path) => normalized.endsWith(`/${path}`));
}

const designSystemSchema = z.tuple([
  z.object({
    allowBrandFiles: z.array(z.string().min(1)).optional(),
    enforceStrictPaths: z.array(z.string().min(1)).optional(),
  }),
]);

const FORBIDDEN_STYLE_PROPS = new Set([
  "color",
  "background",
  "backgroundColor",
  "borderColor",
  "borderTopColor",
  "borderBottomColor",
  "fontSize",
  "fontFamily",
  "fontWeight",
  "fontStyle",
  "lineHeight",
  "letterSpacing",
  "padding",
  "paddingTop",
  "paddingBottom",
  "paddingLeft",
  "paddingRight",
  "margin",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "gap",
  "borderRadius",
  "boxShadow",
]);

const COLOR_ATTR_NAMES = new Set([
  "fill",
  "stroke",
  "color",
  "stopColor",
  "gradientStartColor",
  "gradientStopColor",
]);

const RAW_COLOR_PATTERN = /(?:#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\()/u;

const RAW_COLOR_TW_PATTERN =
  /\b(?:bg|text|border|ring|stroke|fill)-\[(?:#|rgba?\(|hsla?\()/u;

const stringSchema = z.string();

function matchesAnyPrefix(filename: string, prefixes: string[]) {
  const normalized = filename.replaceAll("\\", "/");

  return prefixes.some(
    (prefix) =>
      normalized.endsWith(`/${prefix}`) || normalized.includes(`/${prefix}`),
  );
}

const noRawDesignStyles = defineRule({
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          allowBrandFiles: {
            type: "array",
            items: { type: "string", minLength: 1 },
          },
          enforceStrictPaths: {
            type: "array",
            items: { type: "string", minLength: 1 },
          },
        },
        additionalProperties: false,
      },
    ],
    docs: {
      description:
        "Enforce Tailwind CSS and Ember design-system tokens across src/web; disallow raw CSS file imports, hardcoded colors, inline design styles, and off-scale arbitrary typography/spacing.",
    },
    messages: {
      rawCssImport:
        "Do not import extra raw CSS files ({{source}}). Style with Tailwind CSS and @theme tokens in src/web/styles.css.",
      hardcodedColor:
        "Use Ember design-system tokens (e.g. bg-card, text-signal, border-border) instead of hardcoded colors.",
      inlineDesignStyle:
        "Move inline style property '{{prop}}' to Tailwind CSS design-system utilities.",
      offScaleArbitrary:
        "Replace off-scale arbitrary Tailwind token '{{token}}' with the 4px spacing scale or @theme typography tokens from DESIGN.md.",
    },
  },
  create(context) {
    const [options] = designSystemSchema.parse(context.options);
    const allowBrandFiles = options.allowBrandFiles ?? [];
    const enforceStrictPaths = options.enforceStrictPaths ?? [];
    const filename = context.physicalFilename.replaceAll("\\", "/");

    if (!filename.includes("/web/src/")) {
      return {};
    }

    const isBrandFile = matchesAnyPath(filename, allowBrandFiles);
    const isStrict = matchesAnyPrefix(filename, enforceStrictPaths);

    const checkClassText = (
      node: NonNullable<Parameters<typeof context.report>[0]["node"]>,
      text: string,
    ) => {
      if (!isBrandFile && RAW_COLOR_TW_PATTERN.test(text)) {
        context.report({ node, messageId: "hardcodedColor" });
      }

      if (isStrict) {
        const offScale = findOffScaleDesignToken(text);

        if (offScale !== null) {
          context.report({
            node,
            messageId: "offScaleArbitrary",
            data: { token: offScale },
          });
        }
      }
    };

    return {
      ImportDeclaration(node) {
        const src = stringSchema.safeParse(node.source.value);

        if (!src.success || !src.data.endsWith(".css")) {
          return;
        }

        const isMainStyles =
          filename.endsWith("/web/src/main.tsx") && src.data === "./styles.css";

        if (!isMainStyles) {
          context.report({
            node,
            messageId: "rawCssImport",
            data: { source: src.data },
          });
        }
      },
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier") {
          return;
        }

        const attrName = node.name.name;

        if (attrName === "className") {
          if (node.value?.type === "Literal") {
            const literalClass = stringSchema.safeParse(node.value.value);

            if (literalClass.success) {
              checkClassText(node, literalClass.data);
            }
          } else if (
            node.value?.type === "JSXExpressionContainer" &&
            node.value.expression.type === "TemplateLiteral"
          ) {
            for (const quasi of node.value.expression.quasis) {
              checkClassText(quasi, quasi.value.raw);
            }
          }

          return;
        }

        if (
          !isBrandFile &&
          COLOR_ATTR_NAMES.has(attrName) &&
          node.value?.type === "Literal"
        ) {
          const literalColor = stringSchema.safeParse(node.value.value);

          if (
            literalColor.success &&
            RAW_COLOR_PATTERN.test(literalColor.data)
          ) {
            context.report({ node, messageId: "hardcodedColor" });
          }

          return;
        }

        if (
          attrName === "style" &&
          node.value?.type === "JSXExpressionContainer" &&
          node.value.expression.type === "ObjectExpression"
        ) {
          for (const prop of node.value.expression.properties) {
            if (prop.type !== "Property" || prop.key.type !== "Identifier") {
              continue;
            }

            if (!isBrandFile && prop.value.type === "Literal") {
              const styleLiteral = stringSchema.safeParse(prop.value.value);

              if (
                styleLiteral.success &&
                RAW_COLOR_PATTERN.test(styleLiteral.data)
              ) {
                context.report({ node: prop, messageId: "hardcodedColor" });
              }
            }

            if (
              isStrict &&
              !isBrandFile &&
              FORBIDDEN_STYLE_PROPS.has(prop.key.name)
            ) {
              context.report({
                node: prop,
                messageId: "inlineDesignStyle",
                data: { prop: prop.key.name },
              });
            }
          }
        }
      },
    };
  },
});

/** This repository's own lint rules; the workspace layout lives in the root `.oxlintrc.json`. */
export default definePlugin({
  meta: { name: "overture" },
  rules: {
    "no-disable-directives": noDisableDirectives,
    "no-hardcoded-geography": noHardcodedGeography,
    "no-raw-design-styles": noRawDesignStyles,
  },
});
