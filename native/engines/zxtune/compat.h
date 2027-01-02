/* Included before every ZXTune source: it counts on what libstdc++ has and Emscripten's libc++
   has not. Iterators of string_view and array are plain pointers, and there is a string_view of
   uint16_t (only its data, size and iterators are used). */
#pragma once
#include <version>
#undef _LIBCPP_ABI_USE_WRAP_ITER_IN_STD_STRING_VIEW
#undef _LIBCPP_ABI_USE_WRAP_ITER_IN_STD_ARRAY
#include <cstdint>
#include <cstring>
#include <ios>
#include <string>

template <>
struct std::char_traits<uint16_t> {
  using char_type = uint16_t;
  using int_type = uint32_t;
  using off_type = std::streamoff;
  using pos_type = std::streampos;
  using state_type = std::mbstate_t;
  static constexpr void assign(char_type &a, const char_type &b) noexcept { a = b; }
  static constexpr bool eq(char_type a, char_type b) noexcept { return a == b; }
  static constexpr bool lt(char_type a, char_type b) noexcept { return a < b; }
  static constexpr int compare(const char_type *a, const char_type *b, size_t n) {
    for (; n; n--, a++, b++)
      if (*a != *b) return *a < *b ? -1 : 1;
    return 0;
  }
  static constexpr size_t length(const char_type *s) {
    size_t n = 0;
    while (s[n]) n++;
    return n;
  }
  static constexpr const char_type *find(const char_type *s, size_t n, const char_type &c) {
    for (; n; n--, s++)
      if (*s == c) return s;
    return nullptr;
  }
  static char_type *move(char_type *d, const char_type *s, size_t n) { return static_cast<char_type *>(std::memmove(d, s, n * 2)); }
  static char_type *copy(char_type *d, const char_type *s, size_t n) { return static_cast<char_type *>(std::memcpy(d, s, n * 2)); }
  static constexpr char_type *assign(char_type *d, size_t n, char_type c) {
    for (size_t i = 0; i < n; i++) d[i] = c;
    return d;
  }
  static constexpr char_type to_char_type(int_type c) noexcept { return char_type(c); }
  static constexpr int_type to_int_type(char_type c) noexcept { return c; }
  static constexpr bool eq_int_type(int_type a, int_type b) noexcept { return a == b; }
  static constexpr int_type eof() noexcept { return ~0u; }
  static constexpr int_type not_eof(int_type c) noexcept { return c == eof() ? 0 : c; }
};
