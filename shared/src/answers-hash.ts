/**
 * The canonical hash of the answers shown on a review card (`docs/SPEC.md` §6), shared by every package.
 *
 * The card sends this hash with Approve; the engine recomputes it from the answers it stored and refuses a
 * mismatch as stale. It is a pure, synchronous SHA-256 over canonical JSON so the same bytes come out in Bun,
 * a browser and a Cloudflare Worker, with no `node:crypto` and no awaited WebCrypto.
 *
 * SHA-256 is defined on 32-bit words. This implementation keeps every word as a plain JavaScript number below
 * 2^32 and expresses XOR, AND, NOT, rotation and addition arithmetically, so it needs no bitwise operators and
 * runs unchanged under the project's `no-bitwise` lint rule.
 */

/** The five fields the hash covers; `required` is a card hint and is never hashed. */
export interface AnswerHashInput {
  fieldId: string;
  label: string;
  value: string;
  source: string;
  flagged: boolean;
}

/** 2^32, the modulus every word addition wraps at. */
const WORD_MODULUS = 4_294_967_296;

/** The largest 32-bit word, used for the arithmetic NOT. */
const WORD_MASK = 4_294_967_295;

/** The SHA-256 round constants, FIPS 180-4 §4.2.2. */
const ROUND_CONSTANTS = [
  0x42_8a_2f_98, 0x71_37_44_91, 0xb5_c0_fb_cf, 0xe9_b5_db_a5, 0x39_56_c2_5b,
  0x59_f1_11_f1, 0x92_3f_82_a4, 0xab_1c_5e_d5, 0xd8_07_aa_98, 0x12_83_5b_01,
  0x24_31_85_be, 0x55_0c_7d_c3, 0x72_be_5d_74, 0x80_de_b1_fe, 0x9b_dc_06_a7,
  0xc1_9b_f1_74, 0xe4_9b_69_c1, 0xef_be_47_86, 0x0f_c1_9d_c6, 0x24_0c_a1_cc,
  0x2d_e9_2c_6f, 0x4a_74_84_aa, 0x5c_b0_a9_dc, 0x76_f9_88_da, 0x98_3e_51_52,
  0xa8_31_c6_6d, 0xb0_03_27_c8, 0xbf_59_7f_c7, 0xc6_e0_0b_f3, 0xd5_a7_91_47,
  0x06_ca_63_51, 0x14_29_29_67, 0x27_b7_0a_85, 0x2e_1b_21_38, 0x4d_2c_6d_fc,
  0x53_38_0d_13, 0x65_0a_73_54, 0x76_6a_0a_bb, 0x81_c2_c9_2e, 0x92_72_2c_85,
  0xa2_bf_e8_a1, 0xa8_1a_66_4b, 0xc2_4b_8b_70, 0xc7_6c_51_a3, 0xd1_92_e8_19,
  0xd6_99_06_24, 0xf4_0e_35_85, 0x10_6a_a0_70, 0x19_a4_c1_16, 0x1e_37_6c_08,
  0x27_48_77_4c, 0x34_b0_bc_b5, 0x39_1c_0c_b3, 0x4e_d8_aa_4a, 0x5b_9c_ca_4f,
  0x68_2e_6f_f3, 0x74_8f_82_ee, 0x78_a5_63_6f, 0x84_c8_78_14, 0x8c_c7_02_08,
  0x90_be_ff_fa, 0xa4_50_6c_eb, 0xbe_f9_a3_f7, 0xc6_71_78_f2,
] as const;

/**
 * Combines two nibbles (0–15) the way `kind` asks, using only arithmetic.
 * @param kind `xor` for bits that differ, `and` for bits set in both.
 * @param left The left nibble.
 * @param right The right nibble.
 * @returns The combined nibble.
 */
function combineNibble(
  kind: "xor" | "and",
  left: number,
  right: number,
): number {
  let value = 0;
  let scale = 1;
  let a = left;
  let b = right;

  for (let bit = 0; bit < 4; bit += 1) {
    const aBit = a % 2;
    const bBit = b % 2;
    const keep = kind === "and" ? aBit === 1 && bBit === 1 : aBit !== bBit;

    if (keep) {
      value += scale;
    }

    a = (a - aBit) / 2;
    b = (b - bBit) / 2;
    scale *= 2;
  }

  return value;
}

/**
 * Builds the 16×16 nibble lookup table for one 32-bit combination.
 * @param kind `xor` or `and`.
 * @returns 256 entries indexed by `left * 16 + right`.
 */
function buildNibbleTable(kind: "xor" | "and"): Uint8Array {
  const table = new Uint8Array(256);

  for (let left = 0; left < 16; left += 1) {
    for (let right = 0; right < 16; right += 1) {
      table[left * 16 + right] = combineNibble(kind, left, right);
    }
  }

  return table;
}

const XOR_NIBBLES = buildNibbleTable("xor");

const AND_NIBBLES = buildNibbleTable("and");

/**
 * Combines two 32-bit words nibble by nibble through a lookup table.
 * @param table The table built by `buildNibbleTable`.
 * @param left The left word.
 * @param right The right word.
 * @returns The combined word.
 */
function combineWords(table: Uint8Array, left: number, right: number): number {
  let value = 0;
  let scale = 1;
  let a = left;
  let b = right;

  for (let nibble = 0; nibble < 8; nibble += 1) {
    const aNibble = a % 16;
    const bNibble = b % 16;

    value += (table[aNibble * 16 + bNibble] ?? 0) * scale;
    a = (a - aNibble) / 16;
    b = (b - bNibble) / 16;
    scale *= 16;
  }

  return value;
}

/**
 * XORs two 32-bit words.
 * @param left The left word.
 * @param right The right word.
 * @returns The XOR.
 */
function xor32(left: number, right: number): number {
  return combineWords(XOR_NIBBLES, left, right);
}

/**
 * ANDs two 32-bit words.
 * @param left The left word.
 * @param right The right word.
 * @returns The AND.
 */
function and32(left: number, right: number): number {
  return combineWords(AND_NIBBLES, left, right);
}

/**
 * Complements a 32-bit word.
 * @param value The word.
 * @returns Every bit flipped.
 */
function not32(value: number): number {
  return WORD_MASK - value;
}

/**
 * Adds 32-bit words modulo 2^32.
 * @param values The words to add.
 * @returns The wrapped sum.
 */
function add32(...values: readonly number[]): number {
  let sum = 0;

  for (const value of values) {
    sum = (sum + value) % WORD_MODULUS;
  }

  return sum;
}

/**
 * Rotates a 32-bit word right.
 * @param value The word.
 * @param bits How many bits to rotate, 1–31.
 * @returns The rotated word.
 */
function rotateRight(value: number, bits: number): number {
  const divisor = 2 ** bits;
  const low = value % divisor;
  const high = (value - low) / divisor;

  return low * 2 ** (32 - bits) + high;
}

/**
 * Formats one 32-bit word as eight lower-case hex digits.
 * @param word The word.
 * @returns The hex digits.
 */
function hexWord(word: number): string {
  return word.toString(16).padStart(8, "0");
}

/**
 * Computes the SHA-256 hex digest of a UTF-8 string, synchronously and without platform APIs.
 * @param text The text to hash.
 * @returns The 64-character lower-case hex digest.
 */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);

  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);

  // SHA-256 appends the message length in bits as a 64-bit big-endian integer.
  view.setUint32(paddedLength - 8, Math.floor(bitLength / WORD_MODULUS), false);
  view.setUint32(paddedLength - 4, bitLength % WORD_MODULUS, false);

  let h0 = 0x6a_09_e6_67;
  let h1 = 0xbb_67_ae_85;
  let h2 = 0x3c_6e_f3_72;
  let h3 = 0xa5_4f_f5_3a;
  let h4 = 0x51_0e_52_7f;
  let h5 = 0x9b_05_68_8c;
  let h6 = 0x1f_83_d9_ab;
  let h7 = 0x5b_e0_cd_19;

  const words = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(offset + index * 4, false);
    }

    for (let index = 16; index < 64; index += 1) {
      const fifteen = words[index - 15] ?? 0;
      const two = words[index - 2] ?? 0;
      const sixteen = words[index - 16] ?? 0;
      const seven = words[index - 7] ?? 0;

      const small0 = xor32(
        xor32(rotateRight(fifteen, 7), rotateRight(fifteen, 18)),
        Math.floor(fifteen / 8),
      );

      const small1 = xor32(
        xor32(rotateRight(two, 17), rotateRight(two, 19)),
        Math.floor(two / 1024),
      );

      words[index] = add32(sixteen, small0, seven, small1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let index = 0; index < 64; index += 1) {
      const big1 = xor32(
        xor32(rotateRight(e, 6), rotateRight(e, 11)),
        rotateRight(e, 25),
      );

      const choose = xor32(and32(e, f), and32(not32(e), g));

      const temp1 = add32(
        h,
        big1,
        choose,
        ROUND_CONSTANTS[index] ?? 0,
        words[index] ?? 0,
      );

      const big0 = xor32(
        xor32(rotateRight(a, 2), rotateRight(a, 13)),
        rotateRight(a, 22),
      );

      const majority = xor32(xor32(and32(a, b), and32(a, c)), and32(b, c));

      const temp2 = add32(big0, majority);

      h = g;
      g = f;
      f = e;
      e = add32(d, temp1);
      d = c;
      c = b;
      b = a;
      a = add32(temp1, temp2);
    }

    h0 = add32(h0, a);
    h1 = add32(h1, b);
    h2 = add32(h2, c);
    h3 = add32(h3, d);
    h4 = add32(h4, e);
    h5 = add32(h5, f);
    h6 = add32(h6, g);
    h7 = add32(h7, h);
  }

  return [
    hexWord(h0),
    hexWord(h1),
    hexWord(h2),
    hexWord(h3),
    hexWord(h4),
    hexWord(h5),
    hexWord(h6),
    hexWord(h7),
  ].join("");
}

/**
 * Hashes every field the user saw: id, label, value, source and the ⚠️ flag, sorted by field id.
 * @param answers The answers in any order.
 * @returns SHA-256 hex over the sorted, canonical answer list.
 */
export function hashAnswers(answers: readonly AnswerHashInput[]): string {
  const canonical = answers
    .map((answer) => ({
      fieldId: answer.fieldId,
      label: answer.label,
      value: answer.value,
      source: answer.source,
      flagged: answer.flagged,
    }))
    .toSorted((left, right) => left.fieldId.localeCompare(right.fieldId));

  return sha256Hex(JSON.stringify(canonical));
}
