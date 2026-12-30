#include "tree_sitter/alloc.h"
#include "tree_sitter/parser.h"

#include <string.h>
#include <wctype.h>

enum TokenType {
  BLOCK_COMMENT_START,
  BLOCK_COMMENT_CONTENT,
  BLOCK_COMMENT_END,

  BLOCK_STRING_START,
  BLOCK_STRING_CONTENT,
  BLOCK_STRING_END,

  SINGLE_QUOTE_STRING_CONTENT,
  DOUBLE_QUOTE_STRING_CONTENT,

  CALL_OPEN,

  ARROW_BLOCK_OPEN,

  MATCH_KEYWORD,
  MATCH_EXPRESSION_KEYWORD,

  CLASS_KEYWORD,
  STATIC_KEYWORD,

  CATCH_KEYWORD,

  CONST_KEYWORD,

  TYPE_KEYWORD,
  AS_KEYWORD,

  MARKUP_SCRIPT_RAW_TEXT,
  MARKUP_STYLE_RAW_TEXT,

  ERROR_SENTINEL,
};

// Block strings may nest through interpolation, ex) `[[ { [=[ ]=] } ]]`, so we
// keep a stack of their levels (number of '=').
#define MAX_BLOCK_STRING_DEPTH 64

typedef struct {
  uint8_t block_comment_level;
  uint8_t block_string_depth;
  uint8_t block_string_levels[MAX_BLOCK_STRING_DEPTH];
} Scanner;

static inline void consume(TSLexer *lexer) { lexer->advance(lexer, false); }

static inline void skip(TSLexer *lexer) { lexer->advance(lexer, true); }

static inline bool consume_char(char c, TSLexer *lexer) {
  if (lexer->lookahead != c) {
    return false;
  }

  consume(lexer);
  return true;
}

static inline uint8_t consume_and_count_char(char c, TSLexer *lexer) {
  uint8_t count = 0;
  while (lexer->lookahead == c) {
    ++count;
    consume(lexer);
  }
  return count;
}

void *tree_sitter_midnight_external_scanner_create() {
  return ts_calloc(1, sizeof(Scanner));
}

void tree_sitter_midnight_external_scanner_destroy(void *payload) {
  ts_free(payload);
}

unsigned tree_sitter_midnight_external_scanner_serialize(void *payload, char *buffer) {
  Scanner *scanner = (Scanner *)payload;
  buffer[0] = (char)scanner->block_comment_level;
  buffer[1] = (char)scanner->block_string_depth;
  memcpy(&buffer[2], scanner->block_string_levels, scanner->block_string_depth);
  return 2 + scanner->block_string_depth;
}

void tree_sitter_midnight_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  Scanner *scanner = (Scanner *)payload;
  memset(scanner, 0, sizeof(Scanner));

  if (length < 2) {
    return;
  }

  scanner->block_comment_level = (uint8_t)buffer[0];
  scanner->block_string_depth = (uint8_t)buffer[1];
  memcpy(scanner->block_string_levels, &buffer[2], scanner->block_string_depth);
}

// '[' {'='} '['
static bool scan_block_start(TSLexer *lexer, uint8_t *level) {
  if (consume_char('[', lexer)) {
    uint8_t count = consume_and_count_char('=', lexer);

    if (consume_char('[', lexer)) {
      *level = count;
      return true;
    }
  }

  return false;
}

// ']' {'='} ']'
static bool scan_block_end(TSLexer *lexer, uint8_t level) {
  if (consume_char(']', lexer)) {
    uint8_t count = consume_and_count_char('=', lexer);
    return count == level && consume_char(']', lexer);
  }

  return false;
}

static inline uint8_t block_string_level(Scanner *scanner) {
  return scanner->block_string_depth > 0
    ? scanner->block_string_levels[scanner->block_string_depth - 1]
    : 0;
}

static bool scan_block_comment_content(Scanner *scanner, TSLexer *lexer) {
  bool has_content = false;

  while (!lexer->eof(lexer)) {
    if (lexer->lookahead == ']') {
      lexer->mark_end(lexer);

      if (scan_block_end(lexer, scanner->block_comment_level)) {
        return has_content;
      }
    } else {
      consume(lexer);
    }

    has_content = true;
  }

  lexer->mark_end(lexer);
  return has_content;
}

// Block string content stops at an (unescaped) interpolation or at the closing
// quote matching the opening level.
static bool scan_block_string_content(Scanner *scanner, TSLexer *lexer) {
  uint8_t level = block_string_level(scanner);
  bool has_content = false;

  while (!lexer->eof(lexer)) {
    if (lexer->lookahead == '{') {
      break;
    } else if (lexer->lookahead == '\\') {
      consume(lexer);

      if (lexer->lookahead == '{' || lexer->lookahead == '}') {
        consume(lexer);
      }
    } else if (lexer->lookahead == ']') {
      lexer->mark_end(lexer);

      if (scan_block_end(lexer, level)) {
        return has_content;
      }
    } else {
      consume(lexer);
    }

    has_content = true;
  }

  lexer->mark_end(lexer);
  return has_content;
}

// Quoted string content stops at escapes (lexed by the grammar), the closing
// quote, newlines (unterminated string), and (for double quotes) interpolation.
static bool scan_quote_string_content(TSLexer *lexer, char quote) {
  bool has_content = false;

  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;

    if (c == quote || c == '\\' || c == '\n' || (quote == '"' && c == '{')) {
      break;
    }

    consume(lexer);
    has_content = true;
  }

  lexer->mark_end(lexer);
  return has_content;
}

static inline bool is_identifier_char(int32_t c) { return iswalnum(c) || c == '_'; }

// scan_match scans `match` as a keyword, unless it is followed by something
// that continues a name (same as midnight's isMatchStatement):
//
//   match = 1, match, y = ..., match.x, match[i], match:f(), match += 1, match(x)
//
// `match (x) {` is still a match statement.
static bool scan_match(TSLexer *lexer) {
  for (const char *c = "match"; *c; c++) {
    if (!consume_char(*c, lexer)) {
      return false;
    }
  }
  if (is_identifier_char(lexer->lookahead)) {
    return false;
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = MATCH_KEYWORD;

  while (iswspace(lexer->lookahead)) {
    consume(lexer);
  }

  switch (lexer->lookahead) {
    case '=':
    case ',':
    case '[':
    case ':':
      return false;
    case '.':
      // `match ...` (varargs) vs `match.x` / `match ..= x`
      consume(lexer);
      return consume_char('.', lexer) && consume_char('.', lexer);
    case '(': {
      // `match(x)` is a call, `match (x) {` is a match statement.
      unsigned depth = 0;
      do {
        if (lexer->eof(lexer)) {
          return false;
        }
        if (lexer->lookahead == '\'' || lexer->lookahead == '"') {
          int32_t quote = lexer->lookahead;
          consume(lexer);
          while (!lexer->eof(lexer) && lexer->lookahead != quote && lexer->lookahead != '\n') {
            if (lexer->lookahead == '\\') {
              consume(lexer);
            }
            consume(lexer);
          }
        } else if (lexer->lookahead == '(') {
          depth++;
        } else if (lexer->lookahead == ')') {
          depth--;
        }
        consume(lexer);
      } while (depth > 0);

      while (iswspace(lexer->lookahead)) {
        consume(lexer);
      }
      return lexer->lookahead == '{';
    }
  }

  // Assignment operators (`match += 1`, `match //= 2`), but not unary
  // operators (`match -x {`).
  for (int i = 0; i < 2 && lexer->lookahead > 0 && lexer->lookahead < 128 && strchr("+-*/%^|&~<>", lexer->lookahead); i++) {
    consume(lexer);
  }
  return lexer->lookahead != '=';
}

static bool scan_name(TSLexer *lexer, bool allow_constants);
static bool scan_declared_name(TSLexer *lexer);

// scan_class scans `class` as a keyword when a name (not a keyword) follows on
// the same line (same as midnight's isClassDeclaration):
//
//   class Foo {, local class Foo : Base {
//
// but not `class = 1`, `local class`, `class.x`, or `class(x)`.
static bool scan_class(TSLexer *lexer, const char *rest) {
  for (const char *c = rest; *c; c++) {
    if (!consume_char(*c, lexer)) {
      return false;
    }
  }
  if (is_identifier_char(lexer->lookahead)) {
    return false;
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = CLASS_KEYWORD;

  while (lexer->lookahead == ' ' || lexer->lookahead == '\t' || lexer->lookahead == '\r') {
    consume(lexer);
  }
  return scan_declared_name(lexer);
}

// scan_const scans `const` as a keyword when what it declares follows on the
// same line, a name (not a keyword) or a destructure (same as midnight's
// isConstDeclaration):
//
//   const x = 1, const { a } = t, module const [a, b] = l
//
// but not `const = 1`, `const.x`, or `const(x)`. (midnight also checks that
// `const` isn't a variable in scope before a destructure, ex. `const[1] = 2`,
// which a scanner can't.)
static bool scan_const(TSLexer *lexer) {
  for (const char *c = "onst"; *c; c++) {
    if (!consume_char(*c, lexer)) {
      return false;
    }
  }
  if (is_identifier_char(lexer->lookahead)) {
    return false;
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = CONST_KEYWORD;

  while (lexer->lookahead == ' ' || lexer->lookahead == '\t' || lexer->lookahead == '\r') {
    consume(lexer);
  }
  if (lexer->lookahead == '{' || lexer->lookahead == '[') {
    return true;
  }
  return scan_declared_name(lexer);
}

// scan_declared_name checks for a name that isn't a keyword (what `class`,
// `const`, and `type` declare), consuming it.
static bool scan_declared_name(TSLexer *lexer) { return scan_name(lexer, false); }

// scan_name checks for a name that isn't a keyword, consuming it. `true`,
// `false`, and `nil` only count when allow_constants is set.
static bool scan_name(TSLexer *lexer, bool allow_constants) {
  if (!(iswalpha(lexer->lookahead) || lexer->lookahead == '_')) {
    return false;
  }

  char name[16];
  unsigned len = 0;
  while (is_identifier_char(lexer->lookahead)) {
    if (len < sizeof(name) - 1) {
      name[len] = (char)lexer->lookahead;
    }
    len++;
    consume(lexer);
  }
  if (len >= sizeof(name)) {
    return true; // longer than any keyword
  }
  name[len] = '\0';

  static const char *keywords[] = {
    "break", "continue", "do", "else", "elseif", "for", "function", "global",
    "goto", "if", "in", "local", "module", "repeat", "return", "until",
    "while", "true", "false", "nil", // (the constants last)
  };
  for (unsigned i = 0; i < sizeof(keywords) / sizeof(keywords[0]); i++) {
    if (strcmp(name, keywords[i]) == 0) {
      return allow_constants && i >= sizeof(keywords) / sizeof(keywords[0]) - 3;
    }
  }
  return true;
}

// scan_type scans `type` as a keyword when a name (not a keyword) follows on the
// same line, then `=` or `<` (same as midnight's isTypeDeclaration):
//
//   type A = string, type B<T> = T[]
//
// but not `type = 1`, `type.x`, or `type(x)`.
static bool scan_type(TSLexer *lexer) {
  for (const char *c = "type"; *c; c++) {
    if (!consume_char(*c, lexer)) {
      return false;
    }
  }
  if (is_identifier_char(lexer->lookahead)) {
    return false;
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = TYPE_KEYWORD;

  while (lexer->lookahead == ' ' || lexer->lookahead == '\t' || lexer->lookahead == '\r') {
    consume(lexer);
  }
  if (!scan_declared_name(lexer)) {
    return false;
  }
  while (iswspace(lexer->lookahead)) {
    consume(lexer);
  }
  if (lexer->lookahead == '=') {
    consume(lexer);
    return lexer->lookahead != '=' && lexer->lookahead != '>';
  }
  return lexer->lookahead == '<';
}

// scan_as scans `as` as a keyword after an expression, when something that can
// start a type follows on the same line (same as midnight's isAs). The caller
// checks that it's on the same line as the expression.
static bool scan_as(TSLexer *lexer) {
  if (!consume_char('a', lexer) || !consume_char('s', lexer) || is_identifier_char(lexer->lookahead)) {
    return false;
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = AS_KEYWORD;

  while (lexer->lookahead == ' ' || lexer->lookahead == '\t' || lexer->lookahead == '\r') {
    consume(lexer);
  }
  switch (lexer->lookahead) {
    case '(':
    case '{':
    case '\'':
    case '"':
      return true;
  }
  return iswdigit(lexer->lookahead) || scan_name(lexer, true);
}

// scan_static scans `static` as a keyword when a name follows on the same line
// (`static parse(s) {`), so `static = 1` and `static() {}` stay names.
static bool scan_static(TSLexer *lexer) {
  for (const char *c = "static"; *c; c++) {
    if (!consume_char(*c, lexer)) {
      return false;
    }
  }
  if (is_identifier_char(lexer->lookahead)) {
    return false;
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = STATIC_KEYWORD;

  while (lexer->lookahead == ' ' || lexer->lookahead == '\t' || lexer->lookahead == '\r') {
    consume(lexer);
  }
  return iswalpha(lexer->lookahead) || lexer->lookahead == '_';
}

// scan_catch scans `catch` (after its `c`) as a keyword after an expression.
// On the line after the expression (newline), it's still a name when followed
// by something that continues one at the start of a statement (same as
// midnight's isCatch):
//
//   catch = 1, catch, y = ..., catch.x, catch[i], catch:f(), catch(x), catch += 1
static bool scan_catch(TSLexer *lexer, bool newline) {
  for (const char *c = "atch"; *c; c++) {
    if (!consume_char(*c, lexer)) {
      return false;
    }
  }
  if (is_identifier_char(lexer->lookahead)) {
    return false;
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = CATCH_KEYWORD;
  if (!newline) {
    return true;
  }

  while (iswspace(lexer->lookahead)) {
    consume(lexer);
  }
  switch (lexer->lookahead) {
    case '=':
    case ',':
    case '.':
    case '[':
    case ':':
    case '(':
      return false;
  }
  for (int i = 0; i < 2 && lexer->lookahead > 0 && lexer->lookahead < 128 && strchr("+-*/%^|&~<>", lexer->lookahead); i++) {
    consume(lexer);
  }
  return lexer->lookahead != '=';
}

// skip_quoted skips a quoted string (lookahead is its quote), on one line.
static void skip_quoted(TSLexer *lexer) {
  int32_t quote = lexer->lookahead;
  consume(lexer);
  while (!lexer->eof(lexer) && lexer->lookahead != quote && lexer->lookahead != '\n') {
    if (lexer->lookahead == '\\') {
      consume(lexer);
    }
    consume(lexer);
  }
  if (lexer->lookahead == quote) {
    consume(lexer);
  }
}

// scan_to_arm scans past a match subject to its `{`, and then to the first
// arm's `=>` (before any `{` / `}`, outside of brackets and strings), like
// midnight's isMatchExpression / isMatchArm.
static bool scan_to_arm(TSLexer *lexer) {
  bool in_arms = false;
  unsigned depth = 0;
  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;
    if (c == '\'' || c == '"') {
      skip_quoted(lexer);
      continue;
    }
    if (c == '(' || c == '[') {
      depth++;
    } else if ((c == ')' || c == ']') && depth > 0) {
      depth--;
    } else if (depth == 0) {
      if (c == '{') {
        if (in_arms) {
          return false; // an arm's body, before any `=>`
        }
        in_arms = true;
      } else if (c == '}' || c == ';') {
        return false;
      } else if (c == '=') {
        consume(lexer);
        if (lexer->lookahead == '>') {
          return in_arms;
        }
        if (!in_arms && lexer->lookahead != '=') {
          return false; // `match = 1`
        }
        continue;
      } else if (c == ',' && !in_arms) {
        return false;
      }
    }
    consume(lexer);
  }
  return false;
}

// scan_match_expression scans `match` as the keyword of a match expression
// (where an expression is expected), like midnight's isMatchExpression: the
// subject starts on the same line (w/ a name, number, string, `(`, or a
// unary operator), and is followed by `{` and an arm (`... =>`). So
// `match - 1`, `match + x`, and `local y = match` (the next statement on the
// next line) stay names, and `match #rows { 0 => ... }` is a match.
static bool scan_match_expression(TSLexer *lexer) {
  for (const char *c = "match"; *c; c++) {
    if (!consume_char(*c, lexer)) {
      return false;
    }
  }
  if (is_identifier_char(lexer->lookahead)) {
    return false;
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = MATCH_EXPRESSION_KEYWORD;

  while (lexer->lookahead == ' ' || lexer->lookahead == '\t') {
    consume(lexer);
  }

  int32_t c = lexer->lookahead;
  if (!(iswalpha(c) || c == '_' || iswdigit(c) || c == '\'' || c == '"' || c == '(' ||
        c == '-' || c == '!' || c == '#' || c == '~')) {
    return false;
  }
  return scan_to_arm(lexer);
}

// scan_raw_text scans the content of a <script> / <style> up to (not including)
// `</` + tag, like midnight's markupRawText. Empty content is no token.
static bool scan_raw_text(TSLexer *lexer, const char *tag) {
  bool has_content = false;

  while (!lexer->eof(lexer)) {
    if (lexer->lookahead == '<') {
      lexer->mark_end(lexer);
      consume(lexer);
      if (consume_char('/', lexer)) {
        const char *c = tag;
        while (*c && consume_char(*c, lexer)) {
          c++;
        }
        if (!*c) {
          return has_content;
        }
      }
      has_content = true;
      continue;
    }
    consume(lexer);
    has_content = true;
  }

  // unterminated, take the rest
  lexer->mark_end(lexer);
  return has_content;
}

bool tree_sitter_midnight_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
  Scanner *scanner = (Scanner *)payload;
  bool in_error_recovery = valid_symbols[ERROR_SENTINEL];

  if (!in_error_recovery) {
    if (valid_symbols[MARKUP_SCRIPT_RAW_TEXT] || valid_symbols[MARKUP_STYLE_RAW_TEXT]) {
      bool script = valid_symbols[MARKUP_SCRIPT_RAW_TEXT];
      lexer->result_symbol = script ? MARKUP_SCRIPT_RAW_TEXT : MARKUP_STYLE_RAW_TEXT;
      if (scan_raw_text(lexer, script ? "script" : "style")) {
        return true;
      }
      // empty: fall through, the closing tag is lexed by the grammar
      return false;
    }

    // Inside strings: never skip whitespace or look for comments.
    if (valid_symbols[BLOCK_STRING_END] || valid_symbols[BLOCK_STRING_CONTENT]) {
      if (valid_symbols[BLOCK_STRING_END] && scan_block_end(lexer, block_string_level(scanner))) {
        if (scanner->block_string_depth > 0) {
          --scanner->block_string_depth;
        }

        lexer->result_symbol = BLOCK_STRING_END;
        return true;
      }

      if (valid_symbols[BLOCK_STRING_CONTENT] && scan_block_string_content(scanner, lexer)) {
        lexer->result_symbol = BLOCK_STRING_CONTENT;
        return true;
      }

      return false;
    }

    if (valid_symbols[SINGLE_QUOTE_STRING_CONTENT]) {
      lexer->result_symbol = SINGLE_QUOTE_STRING_CONTENT;
      return scan_quote_string_content(lexer, '\'');
    }

    if (valid_symbols[DOUBLE_QUOTE_STRING_CONTENT]) {
      lexer->result_symbol = DOUBLE_QUOTE_STRING_CONTENT;
      return scan_quote_string_content(lexer, '"');
    }

    if (valid_symbols[BLOCK_COMMENT_END] || valid_symbols[BLOCK_COMMENT_CONTENT]) {
      if (valid_symbols[BLOCK_COMMENT_END] && scan_block_end(lexer, scanner->block_comment_level)) {
        lexer->result_symbol = BLOCK_COMMENT_END;
        return true;
      }

      if (valid_symbols[BLOCK_COMMENT_CONTENT] && scan_block_comment_content(scanner, lexer)) {
        lexer->result_symbol = BLOCK_COMMENT_CONTENT;
        return true;
      }

      return false;
    }
  }

  // Skip horizontal whitespace only, so we know whether a '(' follows on the
  // same line.
  while (lexer->lookahead == ' ' || lexer->lookahead == '\t' || lexer->lookahead == '\r') {
    skip(lexer);
  }

  if (!in_error_recovery && valid_symbols[CALL_OPEN] && consume_char('(', lexer)) {
    lexer->result_symbol = CALL_OPEN;
    return true;
  }

  bool newline = false;
  while (iswspace(lexer->lookahead)) {
    newline = newline || lexer->lookahead == '\n';
    skip(lexer);
  }

  if (!in_error_recovery && valid_symbols[ARROW_BLOCK_OPEN] && consume_char('{', lexer)) {
    lexer->result_symbol = ARROW_BLOCK_OPEN;
    return true;
  }

  if (!in_error_recovery && valid_symbols[MATCH_KEYWORD] && lexer->lookahead == 'm') {
    return scan_match(lexer);
  }

  if (!in_error_recovery && valid_symbols[MATCH_EXPRESSION_KEYWORD] && lexer->lookahead == 'm') {
    return scan_match_expression(lexer);
  }

  // `catch` / `class` / `const` (more than one can be valid, ex. a class
  // declaration after a call statement)
  if (!in_error_recovery && (valid_symbols[CATCH_KEYWORD] || valid_symbols[CLASS_KEYWORD] || valid_symbols[CONST_KEYWORD]) && lexer->lookahead == 'c') {
    consume(lexer);
    if (valid_symbols[CATCH_KEYWORD] && lexer->lookahead == 'a') {
      return scan_catch(lexer, newline);
    }
    if (valid_symbols[CLASS_KEYWORD] && lexer->lookahead == 'l') {
      return scan_class(lexer, "lass");
    }
    if (valid_symbols[CONST_KEYWORD] && lexer->lookahead == 'o') {
      return scan_const(lexer);
    }
    return false;
  }

  if (!in_error_recovery && valid_symbols[TYPE_KEYWORD] && lexer->lookahead == 't') {
    return scan_type(lexer);
  }

  if (!in_error_recovery && valid_symbols[AS_KEYWORD] && !newline && lexer->lookahead == 'a') {
    return scan_as(lexer);
  }

  if (!in_error_recovery && valid_symbols[STATIC_KEYWORD] && lexer->lookahead == 's') {
    return scan_static(lexer);
  }

  if (!in_error_recovery && valid_symbols[BLOCK_STRING_START]) {
    uint8_t level;

    if (scan_block_start(lexer, &level)) {
      if (scanner->block_string_depth == MAX_BLOCK_STRING_DEPTH) {
        return false;
      }

      scanner->block_string_levels[scanner->block_string_depth++] = level;
      lexer->result_symbol = BLOCK_STRING_START;
      return true;
    }
  }

  if (valid_symbols[BLOCK_COMMENT_START] && consume_char('-', lexer) && consume_char('-', lexer)) {
    uint8_t level;

    if (scan_block_start(lexer, &level)) {
      scanner->block_comment_level = level;
      lexer->result_symbol = BLOCK_COMMENT_START;
      return true;
    }
  }

  return false;
}
