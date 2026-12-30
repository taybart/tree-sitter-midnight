/**
 * @file Midnight grammar for tree-sitter
 * @author Munif Tanjim (original Lua grammar)
 * @license MIT
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

// Mirrors the operator precedence of the Erde reference compiler (erde/constants.erde).
// `catch` binds looser than any operator, but an arrow function's expression
// body includes it (`x -> f(x) catch 0`).
const PREC = {
  ARROW: 0, // -> =>
  CATCH: 1, // catch
  OR: 2, // ||
  AND: 3, // &&
  COMPARE: 4, // < > <= >= != ==
  AS: 5, // as
  BIT_OR: 6, // |
  BIT_XOR: 7, // ~
  BIT_AND: 8, // &
  BIT_SHIFT: 9, // << >>
  CONCAT: 10, // ..
  PLUS: 11, // + -
  MULTI: 12, // * / // %
  UNARY: 13, // ! # - ~
  POWER: 14, // ^
};

const ASSIGNMENT_OPERATORS = [
  '=',
  '||=',
  '&&=',
  '..=',
  '+=',
  '-=',
  '*=',
  '/=',
  '//=',
  '%=',
  '^=',
  '|=',
  '~=',
  '&=',
  '<<=',
  '>>=',
];

const list_seq = (rule, separator, trailing_separator = false) =>
  trailing_separator
    ? seq(rule, repeat(seq(separator, rule)), optional(separator))
    : seq(rule, repeat(seq(separator, rule)));

const escape_sequence = (standard_escape_chars) =>
  token.immediate(
    seq(
      '\\',
      choice(
        standard_escape_chars,
        /z\s*/,
        /[0-9]{1,3}/,
        /x[0-9a-fA-F]{2}/,
        /u\{[0-9a-fA-F]+\}/
      )
    )
  );

export default grammar({
  name: 'midnight',

  extras: ($) => [$.comment, /\s/],

  externals: ($) => [
    $._block_comment_start,
    $._block_comment_content,
    $._block_comment_end,

    $._block_string_start,
    $._block_string_content,
    $._block_string_end,

    $._single_quote_string_content,
    $._double_quote_string_content,

    // A '(' on the same line as the preceding token. Midnight only treats '(' as a
    // function call when it is on the same line as the callee, otherwise it
    // starts a new statement.
    $._call_open,

    // A '{' directly following '->' or '=>'. Midnight always parses this as a
    // block (never a table constructor).
    $._arrow_block_open,

    // `match` at the start of a match statement. `match` is a contextual
    // keyword, so the scanner only produces this when the next token can't
    // continue a name (ex. not `match = 1`, `match.x`, or a call `match(x)`).
    $._match_keyword,

    // `match` where an expression is expected (a match expression), which is
    // stricter (same as midnight's isMatchExpression): the subject starts on
    // the same line, so `match - 1` and `local y = match` stay names.
    $._match_expression_keyword,

    // `class` at the start of a class declaration. `class` is a contextual
    // keyword, so the scanner only produces this when a name follows on the
    // same line (same as midnight's isClassDeclaration), so `class = 1` and
    // `local class` stay names.
    $._class_keyword,

    // `static` before a class member's name (on the same line), so
    // `static = 1` and `static() {}` stay a field and a method named static.
    $._static_keyword,

    // `catch` after an expression. `catch` is a contextual keyword: on the
    // line after the expression, the scanner only produces this when the next
    // token can't continue a name (same as midnight's isCatch), so `catch = 1`
    // and `catch(x)` on their own line stay names.
    $._catch_keyword,

    // `const` starting a declaration. `const` is a contextual keyword, so the
    // scanner only produces this when a name or destructure follows on the
    // same line (same as midnight's isConstDeclaration), so `const = 1` and
    // `const(x)` stay names.
    $._const_keyword,

    // `type` starting a type declaration. `type` is a contextual keyword, so
    // the scanner only produces this when a name, then `=` or `<` follow (same
    // as midnight's isTypeDeclaration), so `type(x)` and `type = 1` stay names.
    $._type_keyword,

    // `as` after an expression. `as` is a contextual keyword, so the scanner
    // only produces this when it's on the same line as the expression, and
    // what follows can start a type (same as midnight's isAs).
    $._as_keyword,

    // The content of a <script> / <style>, up to `</script` / `</style` (same
    // as midnight's markupRawText).
    $._markup_script_raw_text,
    $._markup_style_raw_text,

    // Never valid in the grammar. When the scanner sees this as valid, the
    // parser is in error recovery.
    $._error_sentinel,
  ],

  supertypes: ($) => [$.statement, $.expression, $.variable],

  word: ($) => $.identifier,

  conflicts: ($) => [
    // `(a)` vs `(a) -> ...`
    [$.variable, $._parameter],
    [$.expression, $._vararg_parameter],
    // `{ a }` vs `{ a } -> ...`
    [$.variable, $._map_destructured_field],
    [$.variable, $.destructured_field],
    [$.field, $._map_destructured_field],
    // `a => { ... }` as a match arm vs an arrow function
    [$.variable, $.arrow_function],
    // `f() catch e { ... }` (a named block) vs `if f() catch e { ... }` (a
    // fallback, then the if's block), and `catch { x }` (a block) vs a table:
    // whichever parses (a block when both do, see catch_block)
    [$.variable, $.catch_block],
    [$.variable, $.field, $._map_destructured_field],
    [$.catch_block, $.field],
    [$._variable_list, $.expression],
    [$.statement, $.expression],
    [$.catch_statement, $.expression],
    // `(a): T -> ...` (what an arrow function returns) vs `(a):method()`
    [$._parameter, $.default_parameter, $.variable],
    [$.function_type_parameters, $._type_list_item],
    [$.parenthesized_type, $._function_type_parameter],
    [$._function_type_parameter, $._type_list_item],
  ],

  rules: {
    chunk: ($) =>
      seq(
        optional($.hash_bang_line),
        repeat($.statement),
        optional($.return_statement)
      ),

    hash_bang_line: (_) => /#!.*/,

    block: ($) =>
      seq('{', repeat($.statement), optional($.return_statement), '}'),
    _arrow_block: ($) =>
      seq(
        alias($._arrow_block_open, '{'),
        repeat($.statement),
        optional($.return_statement),
        '}'
      ),

    statement: ($) =>
      choice(
        $.empty_statement,
        $.assignment_statement,
        $.function_call,
        $.label_statement,
        $.break_statement,
        $.continue_statement,
        $.goto_statement,
        $.do_statement,
        $.while_statement,
        $.repeat_statement,
        $.if_statement,
        $.match_statement,
        $.for_statement,
        $.variable_declaration,
        $.function_declaration,
        $.class_declaration,
        $.type_declaration,
        $.catch_statement
      ),

    // return [explist | '(' explist ')'] [';']
    return_statement: ($) =>
      seq(
        'return',
        optional(
          choice(
            alias($._expression_list, $.expression_list),
            alias($._parenthesized_expression_list, $.expression_list)
          )
        ),
        optional(';')
      ),

    empty_statement: (_) => ';',

    // varlist ('=' | op'=') explist
    assignment_statement: ($) =>
      seq(
        alias($._variable_list, $.variable_list),
        field('operator', choice(...ASSIGNMENT_OPERATORS)),
        alias($._expression_list, $.expression_list)
      ),
    _variable_list: ($) => list_seq(field('name', $.variable), ','),

    label_statement: ($) => seq('::', $.identifier, '::'),

    break_statement: (_) => 'break',

    continue_statement: (_) => 'continue',

    goto_statement: ($) => seq('goto', $.identifier),

    do_statement: ($) => seq('do', field('body', $.block)),

    while_statement: ($) =>
      seq('while', field('condition', $.expression), field('body', $.block)),

    repeat_statement: ($) =>
      seq(
        'repeat',
        field('body', $.block),
        'until',
        field('condition', $.expression)
      ),

    if_statement: ($) =>
      seq(
        'if',
        field('condition', $.expression),
        field('consequence', $.block),
        repeat(field('alternative', $.elseif_statement)),
        optional(field('alternative', $.else_statement))
      ),
    elseif_statement: ($) =>
      seq(
        'elseif',
        field('condition', $.expression),
        field('consequence', $.block)
      ),
    else_statement: ($) => seq('else', field('body', $.block)),

    // Match statements. `match` is a contextual keyword.
    // 'match' exp '{' {pattern {'|' pattern} ['if' exp] '=>' block [',']} '}'
    match_statement: ($) =>
      seq(
        alias($._match_keyword, 'match'),
        field('value', $.expression),
        '{',
        repeat(field('arm', $.match_arm)),
        '}'
      ),
    match_arm: ($) =>
      seq(
        list_seq(field('pattern', $._match_pattern), '|'),
        optional(seq('if', field('guard', $.expression))),
        '=>',
        field('body', choice($.block, alias($._arrow_block, $.block))),
        optional(',')
      ),
    // Patterns stop before `|` (and lower precedence operators), same as the
    // compiler, so `|` separates patterns.
    _match_pattern: ($) => prec.right(PREC.BIT_XOR, $.expression),

    for_statement: ($) =>
      seq(
        'for',
        field('clause', choice($.for_generic_clause, $.for_numeric_clause)),
        field('body', $.block)
      ),
    for_generic_clause: ($) =>
      seq(
        alias($._declaration_list, $.variable_list),
        'in',
        alias($._expression_list, $.expression_list)
      ),
    for_numeric_clause: ($) =>
      seq(
        field('name', $.identifier),
        field('operator', '='),
        field('start', $.expression),
        ',',
        field('end', $.expression),
        optional(seq(',', field('step', $.expression)))
      ),

    // ('local' | 'global' | 'module' | 'const' | 'module' 'const') declist
    // ['=' explist]
    variable_declaration: ($) =>
      seq(
        choice(
          seq(field('scope', $.scope), optional(field('const', alias($._const_keyword, 'const')))),
          field('const', alias($._const_keyword, 'const'))
        ),
        alias($._declaration_list, $.variable_list),
        optional(
          seq(
            field('operator', '='),
            alias($._expression_list, $.expression_list)
          )
        )
      ),
    _declaration_list: ($) =>
      list_seq(
        seq(field('name', $._declaration), optional(field('type', $.type_annotation))),
        ','
      ),
    _declaration: ($) =>
      choice($.identifier, $.array_destructure, $.map_destructure),

    scope: (_) => choice('local', 'global', 'module'),

    // '[' name ['=' exp] {',' name ['=' exp]} [','] ']'
    array_destructure: ($) =>
      seq('[', list_seq($.destructured_field, ',', true), ']'),
    // '{' key [':' name] ['=' exp] {',' ...} [','] '}'
    map_destructure: ($) =>
      seq(
        '{',
        list_seq(alias($._map_destructured_field, $.destructured_field), ',', true),
        '}'
      ),
    destructured_field: ($) =>
      seq(
        field('name', $.identifier),
        optional(seq('=', field('default', $.expression)))
      ),
    _map_destructured_field: ($) =>
      seq(
        field('key', $.identifier),
        optional(seq(':', field('name', $.identifier))),
        optional(seq('=', field('default', $.expression)))
      ),

    // call 'catch' [Name] block: any statements, run when the call throws
    //   risky() catch e { log(e) }
    catch_statement: ($) =>
      seq(
        field('value', $.function_call),
        alias($._catch_keyword, 'catch'),
        optional(field('name', $.identifier)),
        field('body', $.block)
      ),

    // ['local' | 'global' | 'module'] 'function' funcname params block
    function_declaration: ($) =>
      choice(
        seq('function', field('name', $._function_name), $._function_body),
        seq(
          field('scope', $.scope),
          'function',
          field('name', $.identifier),
          $._function_body
        )
      ),
    // funcname ::= Name {'.' Name} [':' Name]
    _function_name: ($) =>
      choice(
        $._function_name_prefix_expression,
        alias(
          $._function_name_method_index_expression,
          $.method_index_expression
        )
      ),
    _function_name_prefix_expression: ($) =>
      choice(
        $.identifier,
        alias($._function_name_dot_index_expression, $.dot_index_expression)
      ),
    _function_name_dot_index_expression: ($) =>
      seq(
        field('table', $._function_name_prefix_expression),
        '.',
        field('field', $.identifier)
      ),
    _function_name_method_index_expression: ($) =>
      seq(
        field('table', $._function_name_prefix_expression),
        ':',
        field('method', $.identifier)
      ),
    // ['local' | 'global' | 'module'] 'class' Name [':' Name {'.' Name}] class_body
    class_declaration: ($) =>
      seq(
        optional(field('scope', $.scope)),
        alias($._class_keyword, 'class'),
        field('name', $.identifier),
        optional(seq(':', field('parent', $._function_name_prefix_expression))),
        field('body', $.class_body)
      ),
    // '{' {member [',' | ';']} '}'
    class_body: ($) =>
      seq(
        '{',
        repeat(seq(choice($.class_field, $.class_method), optional(choice(',', ';')))),
        '}'
      ),
    // Name '=' exp | Name ':' type ['=' exp]
    class_field: ($) =>
      seq(
        field('name', $.identifier),
        choice(
          seq('=', field('value', $.expression)),
          seq(
            field('type', $.type_annotation),
            optional(seq('=', field('value', $.expression)))
          )
        )
      ),
    // ['static'] Name params block (`new` is the constructor)
    class_method: ($) =>
      seq(
        optional(field('static', alias($._static_keyword, 'static'))),
        field('name', $.identifier),
        $._function_body
      ),

    // ['<' Name {',' Name} '>'] params [':' type] block
    _function_body: ($) =>
      seq(
        optional(field('type_parameters', $.type_parameters)),
        field('parameters', $.parameters),
        optional(field('return_type', alias($._return_annotation, $.type_annotation))),
        field('body', $.block)
      ),

    // '(' [param {',' param}] [',' '...' [Name]] [','] ')', each with an
    // optional ':' type
    parameters: ($) =>
      seq(
        '(',
        optional(
          choice(
            seq(
              list_seq($._parameter, ','),
              optional(seq(',', $._vararg_parameter)),
              optional(',')
            ),
            seq($._vararg_parameter, optional(','))
          )
        ),
        ')'
      ),
    _parameter: ($) =>
      choice(
        seq(
          choice($.identifier, $.array_destructure, $.map_destructure),
          optional(field('type', $.type_annotation))
        ),
        $.default_parameter
      ),
    default_parameter: ($) =>
      seq(
        field('name', choice($.identifier, $.array_destructure, $.map_destructure)),
        optional(field('type', $.type_annotation)),
        '=',
        field('value', $.expression)
      ),
    _vararg_parameter: ($) =>
      seq(
        $.vararg_expression,
        optional(field('name', $.identifier)),
        optional(field('type', $.type_annotation))
      ),

    // Types. They're erased by the compiler (see midnight's
    // parse/midnight_types.go).

    // 'type' Name ['<' Name {',' Name} '>'] '=' type
    type_declaration: ($) =>
      seq(
        alias($._type_keyword, 'type'),
        field('name', alias($.identifier, $.type_identifier)),
        optional(field('type_parameters', $.type_parameters)),
        '=',
        field('value', $._type)
      ),
    type_parameters: ($) =>
      seq('<', list_seq(alias($.identifier, $.type_identifier), ','), '>'),

    type_annotation: ($) => seq(':', $._type),
    // What a function returns can also be a list: `(A, B)`, or `()`.
    _return_annotation: ($) => seq(':', $._return_type),
    // The first `->` outside of parentheses starts an arrow function's body, so
    // its type can't be a function type: `(a): ((b) -> c) -> ...`
    _arrow_return_annotation: ($) =>
      seq(
        ':',
        choice(
          $._type_operand,
          $.type_list,
          alias($._arrow_union_type, $.union_type)
        )
      ),

    _type: ($) => choice($._type_operand, $.function_type, $.union_type),
    _return_type: ($) => choice($._type, $.type_list),
    _type_operand: ($) =>
      choice(
        $.named_type,
        $.literal_type,
        $.optional_type,
        $.array_type,
        $.table_type,
        $.parenthesized_type
      ),

    // ['|'] type {'|' type}
    union_type: ($) =>
      prec.left(
        1,
        choice(seq($._type, '|', $._type), seq('|', $._type))
      ),
    _arrow_union_type: ($) =>
      choice(
        seq(optional('|'), $._type_operand, repeat1(seq('|', $._type_operand))),
        seq('|', $._type_operand)
      ),

    // Name {'.' Name} ['<' type {',' type} '>']
    // (after `as`, a `<` starts these instead of being a comparison)
    named_type: ($) =>
      prec.right(
        PREC.POWER,
        seq(
          list_seq(alias($.identifier, $.type_identifier), '.'),
          optional(field('arguments', $.type_arguments))
        )
      ),
    type_arguments: ($) => seq('<', list_seq($._type, ','), '>'),

    literal_type: ($) =>
      choice($.nil, $.true, $.false, $.string, $.number, seq('-', $.number)),
    optional_type: ($) => seq($._type_operand, '?'),
    array_type: ($) => seq($._type_operand, '[', ']'),
    parenthesized_type: ($) => seq('(', $._type, ')'),

    // '{' {(Name | '[' type ']') ':' type [',' | ';']} '}'
    table_type: ($) =>
      seq(
        '{',
        optional(list_seq($.type_field, choice(',', ';'), true)),
        '}'
      ),
    type_field: ($) =>
      seq(
        choice(
          field('name', $.identifier),
          seq('[', field('key', $._type), ']')
        ),
        ':',
        field('type', $._type)
      ),

    // '(' [[Name ':'] type {',' ...} [',' '...' ':' type]] ')' '->' type
    function_type: ($) =>
      prec.right(
        seq(
          field('parameters', $.function_type_parameters),
          '->',
          field('return_type', $._return_type)
        )
      ),
    function_type_parameters: ($) =>
      seq(
        '(',
        optional(
          list_seq(
            choice($._function_type_parameter, $._type_vararg),
            ',',
            true
          )
        ),
        ')'
      ),
    _function_type_parameter: ($) =>
      choice(
        $._type,
        seq(field('name', $.identifier), ':', field('type', $._type))
      ),
    _type_vararg: ($) => seq($.vararg_expression, ':', field('type', $._type)),

    // '(' type ',' type ... ')' or '()'
    type_list: ($) =>
      choice(
        seq('(', ')'),
        seq('(', $._type_list_item, ',', optional(list_seq($._type_list_item, ',', true)), ')'),
        seq('(', $._type_vararg, ')')
      ),
    _type_list_item: ($) => choice($._type, $._type_vararg),

    _expression_list: ($) => list_seq(field('value', $.expression), ','),
    // '(' exp ',' exp {',' exp} [','] ')'
    _parenthesized_expression_list: ($) =>
      seq(
        '(',
        field('value', $.expression),
        repeat1(seq(',', field('value', $.expression))),
        optional(','),
        ')'
      ),

    expression: ($) =>
      choice(
        $.nil,
        $.false,
        $.true,
        $.number,
        $.string,
        $.vararg_expression,
        $.arrow_function,
        $.variable,
        $.function_call,
        $.parenthesized_expression,
        $.table_constructor,
        $.binary_expression,
        $.unary_expression,
        $.markup_element,
        $.if_expression,
        $.match_expression,
        $.catch_expression,
        $.cast_expression
      ),

    // expr 'as' type
    cast_expression: ($) =>
      prec.left(
        PREC.AS,
        seq(
          field('value', $.expression),
          alias($._as_keyword, 'as'),
          field('type', $._type)
        )
      ),

    // expr catch handler: the handler's value when expr throws. The handler is
    // an expression, or a block (w/ the error as `name`) that's one
    // expression (the value) or statements that exit.
    //   local cfg = load(path) catch DEFAULTS
    //   local data = decode(s) catch e { return nil, e }
    catch_expression: ($) =>
      prec.left(
        PREC.CATCH,
        seq(
          field('value', $.expression),
          alias($._catch_keyword, 'catch'),
          field('handler', choice($.expression, $.catch_block))
        )
      ),
    // (preferred over a table / a name followed by a block, when both parse)
    catch_block: ($) =>
      prec.dynamic(
        1,
        seq(
          optional(field('name', $.identifier)),
          '{',
          choice(
            // (a value over a statement, ex. `{ f() }`, same as the compiler)
            prec.dynamic(1, field('value', $.expression)),
            seq(repeat1($.statement), optional($.return_statement)),
            $.return_statement
          ),
          '}'
        )
      ),

    // if / match expressions: where an expression is expected, `if` / `match`
    // have the value of the branch taken. Each branch is one expression (in
    // braces), and the fallback (`else` / `_ =>`) is required.
    //   if c { a } elseif d { b } else { x }
    if_expression: ($) =>
      seq(
        'if',
        field('condition', $.expression),
        '{',
        field('consequence', $.expression),
        '}',
        repeat(field('alternative', $.elseif_expression)),
        field('alternative', $.else_expression)
      ),
    elseif_expression: ($) =>
      seq(
        'elseif',
        field('condition', $.expression),
        '{',
        field('consequence', $.expression),
        '}'
      ),
    else_expression: ($) => seq('else', '{', field('value', $.expression), '}'),

    //   match s { a | b => { x } _ if g => { y } _ => { z } }
    match_expression: ($) =>
      seq(
        alias($._match_expression_keyword, 'match'),
        field('value', $.expression),
        '{',
        repeat(field('arm', $.match_expression_arm)),
        '}'
      ),
    match_expression_arm: ($) =>
      seq(
        list_seq(field('pattern', $._match_pattern), '|'),
        optional(seq('if', field('guard', $.expression))),
        '=>',
        // (the scanner lexes a `{` after `=>` as an arrow block's)
        choice('{', alias($._arrow_block_open, '{')),
        field('value', $.expression),
        '}',
        optional(',')
      ),

    nil: (_) => 'nil',
    false: (_) => 'false',
    true: (_) => 'true',

    number: (_) => {
      const decimal = /([0-9]+(\.[0-9]+)?|\.[0-9]+)([eE][+-]?[0-9]+)?/;
      const hex =
        /0[xX]([0-9a-fA-F]+(\.[0-9a-fA-F]+)?|\.[0-9a-fA-F]+)([pP][+-]?[0-9]+)?/;
      const binary = /0[bB][01]+/;
      return token(choice(decimal, hex, binary));
    },

    string: ($) =>
      choice(
        seq(
          field('start', "'"),
          repeat(
            choice(
              alias($._single_quote_string_content, $.string_content),
              alias($._single_quote_escape_sequence, $.escape_sequence)
            )
          ),
          field('end', "'")
        ),
        seq(
          field('start', '"'),
          repeat(
            choice(
              alias($._double_quote_string_content, $.string_content),
              $.escape_sequence,
              $.interpolation
            )
          ),
          field('end', '"')
        ),
        seq(
          field('start', alias($._block_string_start, '[[')),
          repeat(
            choice(
              alias($._block_string_content, $.string_content),
              $.interpolation
            )
          ),
          field('end', alias($._block_string_end, ']]'))
        )
      ),

    // '{' exp [':%spec'] '}'
    interpolation: ($) =>
      seq('{', $.expression, optional(field('format', $.format_spec)), '}'),
    // `{x:%.2f}`: one string.format directive (same as midnight's
    // midnightFormatSpecPattern). Longer than a method call's `:`, so it wins.
    format_spec: (_) => token(/:%[-+ #0]*[0-9]*(\.[0-9]*)?[cdioxXeEfgGqs]/),

    // Double quote strings additionally allow escaping interpolation braces.
    escape_sequence: (_) => escape_sequence(/[\nabfnrtv\\'"{}]/),
    _single_quote_escape_sequence: (_) => escape_sequence(/[\nabfnrtv\\'"]/),

    vararg_expression: (_) => '...',

    // (params [':' type] | Name | destructure) ('->' | '=>') (block | '(' explist ')' | exp)
    arrow_function: ($) =>
      prec.right(
        PREC.ARROW,
        seq(
          choice(
            seq(
              field('parameters', $.parameters),
              optional(
                field(
                  'return_type',
                  alias($._arrow_return_annotation, $.type_annotation)
                )
              )
            ),
            field(
              'parameters',
              choice($.identifier, $.array_destructure, $.map_destructure)
            )
          ),
          field('operator', choice('->', '=>')),
          field(
            'body',
            choice(
              alias($._arrow_block, $.block),
              alias($._parenthesized_expression_list, $.expression_list),
              $.expression
            )
          )
        )
      ),

    // Strings may also start an index chain, ex) `'abc':upper()`
    _prefix_expression: ($) =>
      prec(
        1,
        choice(
          $.variable,
          $.function_call,
          $.parenthesized_expression,
          $.string
        )
      ),

    variable: ($) =>
      choice($.identifier, $.bracket_index_expression, $.dot_index_expression),
    bracket_index_expression: ($) =>
      seq(
        field('table', $._prefix_expression),
        '[',
        field('field', $.expression),
        ']'
      ),
    dot_index_expression: ($) =>
      seq(
        field('table', choice($._prefix_expression, $.module_reference)),
        '.',
        field('field', $.identifier)
      ),
    // `module` in `module.x`, which always refers to the module's `x`
    module_reference: (_) => 'module',

    function_call: ($) =>
      choice(
        seq(
          field('name', $._prefix_expression),
          field('arguments', $.arguments)
        ),
        // Unlike plain calls, method call arguments may start on a new line.
        seq(
          field('name', $.method_index_expression),
          field('arguments', alias($._method_arguments, $.arguments))
        )
      ),
    method_index_expression: ($) =>
      seq(
        field('table', $._prefix_expression),
        ':',
        field('method', $.identifier)
      ),
    arguments: ($) =>
      seq(
        alias($._call_open, '('),
        optional(list_seq($.expression, ',', true)),
        ')'
      ),
    _method_arguments: ($) =>
      seq(
        choice(alias($._call_open, '('), '('),
        optional(list_seq($.expression, ',', true)),
        ')'
      ),

    parenthesized_expression: ($) => seq('(', $.expression, ')'),

    // '{' [field {',' field} [',']] '}'
    table_constructor: ($) =>
      seq('{', optional(list_seq($.field, ',', true)), '}'),
    field: ($) =>
      choice(
        seq(
          '[',
          field('name', $.expression),
          ']',
          field('operator', '='),
          field('value', $.expression)
        ),
        seq(
          field('name', $.identifier),
          field('operator', '='),
          field('value', $.expression)
        ),
        field('value', $.expression)
      ),

    binary_expression: ($) =>
      choice(
        ...[
          ['||', PREC.OR],
          ['&&', PREC.AND],
          ['<', PREC.COMPARE],
          ['<=', PREC.COMPARE],
          ['==', PREC.COMPARE],
          ['!=', PREC.COMPARE],
          ['>=', PREC.COMPARE],
          ['>', PREC.COMPARE],
          ['|', PREC.BIT_OR],
          ['~', PREC.BIT_XOR],
          ['&', PREC.BIT_AND],
          ['<<', PREC.BIT_SHIFT],
          ['>>', PREC.BIT_SHIFT],
          ['..', PREC.CONCAT],
          ['+', PREC.PLUS],
          ['-', PREC.PLUS],
          ['*', PREC.MULTI],
          ['/', PREC.MULTI],
          ['//', PREC.MULTI],
          ['%', PREC.MULTI],
        ].map(([operator, precedence]) =>
          prec.left(
            precedence,
            seq(
              field('left', $.expression),
              field('operator', operator),
              field('right', $.expression)
            )
          )
        ),
        prec.right(
          PREC.POWER,
          seq(
            field('left', $.expression),
            field('operator', '^'),
            field('right', $.expression)
          )
        )
      ),

    unary_expression: ($) =>
      prec.left(
        PREC.UNARY,
        seq(
          field('operator', choice('!', '#', '-', '~')),
          field('operand', $.expression)
        )
      ),

    // Markup elements (JSX style). An element can only start
    // where an expression can, so `a < b` is still a comparison.
    //
    //   <div class="x" id={id}>text {expr}</div>
    //   <Card {...props} title="t"/>
    //   <>fragment</>
    markup_element: ($) =>
      choice(
        seq(
          field('open_tag', $.markup_opening_element),
          repeat($._markup_child),
          field('close_tag', $.markup_closing_element)
        ),
        // <style> / <script> content is raw text (like HTML), up to its own
        // closing tag, so js like `'<b>' + x + '</b>'` stays in the script
        seq(
          field(
            'open_tag',
            alias($._markup_script_opening_element, $.markup_opening_element)
          ),
          optional(alias($._markup_script_raw_text, $.markup_raw_text)),
          field('close_tag', $.markup_closing_element)
        ),
        seq(
          field(
            'open_tag',
            alias($._markup_style_opening_element, $.markup_opening_element)
          ),
          optional(alias($._markup_style_raw_text, $.markup_raw_text)),
          field('close_tag', $.markup_closing_element)
        ),
        $.markup_self_closing_element
      ),
    _markup_script_opening_element: ($) =>
      seq(
        '<',
        field('name', alias('script', $.markup_tag_name)),
        repeat(field('attribute', $._markup_attribute)),
        '>'
      ),
    _markup_style_opening_element: ($) =>
      seq(
        '<',
        field('name', alias('style', $.markup_tag_name)),
        repeat(field('attribute', $._markup_attribute)),
        '>'
      ),
    markup_opening_element: ($) =>
      seq(
        '<',
        optional(
          seq(
            field('name', $.markup_tag_name),
            repeat(field('attribute', $._markup_attribute))
          )
        ),
        '>'
      ),
    markup_closing_element: ($) =>
      seq('</', optional(field('name', $.markup_tag_name)), '>'),
    markup_self_closing_element: ($) =>
      choice(
        // `script` / `style` are lexed as literal tokens (see the opening
        // element rules below), so they need their own self-closing rules:
        // the generic `markup_tag_name` regex can't match them here.
        seq(
          '<',
          field('name', alias('script', $.markup_tag_name)),
          repeat(field('attribute', $._markup_attribute)),
          '/>'
        ),
        seq(
          '<',
          field('name', alias('style', $.markup_tag_name)),
          repeat(field('attribute', $._markup_attribute)),
          '/>'
        ),
        seq(
          '<',
          field('name', $.markup_tag_name),
          repeat(field('attribute', $._markup_attribute)),
          '/>'
        )
      ),

    // Lowercase (or w/ `-` / `:`) names are HTML elements, others are
    // (dotted) names of components, ex) `ui.Button`.
    markup_tag_name: (_) => /[a-zA-Z_][a-zA-Z0-9_\-.:]*/,

    _markup_attribute: ($) => choice($.markup_attribute, $.markup_spread_attribute),
    // ex) `hx-post="/x"`, `@click={f}`, `x-on:click.prevent`, `disabled`
    markup_attribute: ($) =>
      seq(
        field('name', $.markup_attribute_name),
        optional(
          seq('=', field('value', choice($.string, $.markup_expression)))
        )
      ),
    markup_attribute_name: (_) => /[a-zA-Z_@:][a-zA-Z0-9_\-.:]*/,
    markup_spread_attribute: ($) => seq('{', '...', $.expression, '}'),

    _markup_child: ($) => choice($.markup_text, $.markup_element, $.markup_expression),
    markup_text: (_) => /[^{}<\s]([^{}<]*[^{}<\s])?/,
    // `{}` (or w/ only a comment) is allowed, same as the compiler.
    markup_expression: ($) => seq('{', optional($.expression), '}'),

    identifier: (_) => /[a-zA-Z_][a-zA-Z0-9_]*/,

    comment: ($) =>
      choice(
        seq(
          field('start', '--'),
          field('content', alias(/[^\r\n]*/, $.comment_content))
        ),
        seq(
          field('start', alias($._block_comment_start, '[[')),
          optional(
            field('content', alias($._block_comment_content, $.comment_content))
          ),
          field('end', alias($._block_comment_end, ']]'))
        )
      ),
  },
});
