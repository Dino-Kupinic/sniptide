const ALLOWED_DIRECTIVE =
  /^\s*(?:(?:oxlint|eslint)(?:-[a-z-]+|\s)|@ts-(?:expect-error|ignore|nocheck|check)\b|(?:[@#]__(?:PURE|NO_SIDE_EFFECTS)__|v8 ignore|c8 ignore)\b)/

function isAllowedComment(comment) {
  if (comment.type === "Shebang") return true
  if (comment.type === "Line" && comment.value.startsWith("/")) return true
  return ALLOWED_DIRECTIVE.test(comment.value)
}

function isWordChar(ch) {
  return ch !== undefined && /[\w$]/.test(ch)
}

const noCommentsRule = {
  meta: {
    type: "suggestion",
    fixable: "code",
    schema: [],
    messages: {
      noComment: "Comments are not allowed.",
    },
  },
  create(context) {
    return {
      Program() {
        const sourceCode = context.sourceCode
        const text = sourceCode.text
        for (const comment of sourceCode.getAllComments()) {
          if (isAllowedComment(comment)) continue
          context.report({
            loc: comment.loc,
            messageId: "noComment",
            fix(fixer) {
              const [start, end] = comment.range
              if (comment.type === "Block") {
                let left = start - 1
                while (left >= 0 && (text[left] === " " || text[left] === "\t")) left -= 1
                let right = end
                while (right < text.length && (text[right] === " " || text[right] === "\t"))
                  right += 1
                if (text[left] === "{" && text[right] === "}") {
                  const node = sourceCode.getNodeByRangeIndex?.(start)
                  if (
                    node?.type === "JSXExpressionContainer" ||
                    node?.type === "JSXEmptyExpression" ||
                    node?.parent?.type === "JSXExpressionContainer"
                  ) {
                    return fixer.removeRange([left, right + 1])
                  }
                }
                if (isWordChar(text[start - 1]) && isWordChar(text[end])) {
                  return fixer.replaceTextRange([start, end], " ")
                }
              }
              return fixer.removeRange([start, end])
            },
          })
        }
      },
    }
  },
}

export default {
  meta: { name: "local" },
  rules: {
    "no-comments": noCommentsRule,
  },
}
