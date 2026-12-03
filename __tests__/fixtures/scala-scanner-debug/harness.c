// Runs the Scala external scanner's DEBUG valid-symbols log with every token
// valid but ERROR_SENTINEL. __tests__/scala-scanner-string-safety.test.ts
// builds it with -DDEBUG under AddressSanitizer, next to a copy of scanner.c
// whose log buffer it resizes.
//
// stdout: the logged token names, one per line (what the log should list).
// stderr: the scanner's log, then "harness: done", which the test uses to see
// that the valid-symbols line ended in a newline.
#ifndef DEBUG
#error "build with -DDEBUG: the code under test is the scanner's DEBUG log"
#endif

#include "scanner.c"

static void lexer_advance(TSLexer *lexer, bool skip) {
  (void)lexer;
  (void)skip;
}
static void lexer_mark_end(TSLexer *lexer) { (void)lexer; }
static uint32_t lexer_get_column(TSLexer *lexer) {
  (void)lexer;
  return 0;
}
static bool lexer_is_at_included_range_start(const TSLexer *lexer) {
  (void)lexer;
  return false;
}
static bool lexer_eof(const TSLexer *lexer) {
  (void)lexer;
  return true;
}
static void lexer_log(const TSLexer *lexer, const char *format, ...) {
  (void)lexer;
  (void)format;
}

int main(void) {
  enum { TOKEN_COUNT = sizeof(token_name) / sizeof(token_name[0]) };
  bool valid_symbols[TOKEN_COUNT];
  for (unsigned i = 0; i < TOKEN_COUNT; i++) {
    valid_symbols[i] = i != ERROR_SENTINEL;
  }
  for (unsigned i = 0; i < ERROR_SENTINEL; i++) {
    printf("%s\n", token_name[i]);
  }
  fflush(stdout);

  TSLexer lexer = {
      .lookahead = 0,
      .advance = lexer_advance,
      .mark_end = lexer_mark_end,
      .get_column = lexer_get_column,
      .is_at_included_range_start = lexer_is_at_included_range_start,
      .eof = lexer_eof,
      .log = lexer_log,
  };
  void *scanner = tree_sitter_scala_external_scanner_create();
  tree_sitter_scala_external_scanner_scan(scanner, &lexer, valid_symbols);
  tree_sitter_scala_external_scanner_destroy(scanner);
  fprintf(stderr, "harness: done\n");
  return 0;
}
