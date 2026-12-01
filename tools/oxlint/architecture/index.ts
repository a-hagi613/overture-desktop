/**
 * Overture's architecture lint rules, adapted to the desktop workspaces.
 *
 * Ported from Overture `0f52307d:tools/oxlint/architecture/index.ts`, trimmed to the rules this repository can enforce
 * today: no silence directives, and the SPEC §7.0 rule that search geography is never hard-coded.
 */

import { definePlugin, defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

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

/** This repository's own lint rules; the workspace layout lives in the root `.oxlintrc.json`. */
export default definePlugin({
  meta: { name: "overture" },
  rules: {
    "no-disable-directives": noDisableDirectives,
    "no-hardcoded-geography": noHardcodedGeography,
  },
});
