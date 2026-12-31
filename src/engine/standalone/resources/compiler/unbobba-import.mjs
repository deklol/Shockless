import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);

// scripts/unbobba-import.mjs
import { createHash as createHash3 } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile as readFile7, stat as stat2 } from "node:fs/promises";
import { basename as basename5, join as join7 } from "node:path";

// ../../unbobba/src/pe.ts
var PE = class {
  constructor(data) {
    this.data = data;
    const pe = data.readUInt32LE(60);
    if (data.toString("latin1", pe, pe + 4) !== "PE\0\0") throw new Error("not a PE file");
    const nsec = data.readUInt16LE(pe + 6);
    const optsize = data.readUInt16LE(pe + 20);
    const opt = pe + 24;
    if (data.readUInt16LE(opt) !== 523) throw new Error("not PE32+");
    this.base = Number(data.readBigUInt64LE(opt + 24));
    for (let i = 0; i < nsec; i++) {
      const s = opt + optsize + 40 * i;
      const name = data.toString("latin1", s, s + 8).replace(/\0+$/, "");
      const vsize = data.readUInt32LE(s + 8);
      const rva = data.readUInt32LE(s + 12);
      const rawsize = data.readUInt32LE(s + 16);
      const raw = data.readUInt32LE(s + 20);
      this.sections.set(name, { va: this.base + rva, raw, size: Math.min(vsize, rawsize) });
    }
  }
  data;
  base;
  sections = /* @__PURE__ */ new Map();
  section(name) {
    const s = this.sections.get(name);
    if (!s) throw new Error(`no ${name} section`);
    return { va: s.va, bytes: this.data.subarray(s.raw, s.raw + s.size) };
  }
  /** `n` bytes at `va`, or null when they don't lie inside one section. */
  read(va, n) {
    for (const s of this.sections.values()) {
      if (s.va <= va && va + n <= s.va + s.size) {
        const at = s.raw + va - s.va;
        return this.data.subarray(at, at + n);
      }
    }
    return null;
  }
};

// ../../unbobba/src/crypto.ts
import { createCipheriv, createHash, createHmac, getCiphers } from "node:crypto";
import * as zlib from "node:zlib";

// node_modules/fzstd/esm/index.mjs
var ab = ArrayBuffer;
var u8 = Uint8Array;
var u16 = Uint16Array;
var i16 = Int16Array;
var i32 = Int32Array;
var slc = function(v, s, e) {
  if (u8.prototype.slice)
    return u8.prototype.slice.call(v, s, e);
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v.length)
    e = v.length;
  var n = new u8(e - s);
  n.set(v.subarray(s, e));
  return n;
};
var fill = function(v, n, s, e) {
  if (u8.prototype.fill)
    return u8.prototype.fill.call(v, n, s, e);
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v.length)
    e = v.length;
  for (; s < e; ++s)
    v[s] = n;
  return v;
};
var cpw = function(v, t, s, e) {
  if (u8.prototype.copyWithin)
    return u8.prototype.copyWithin.call(v, t, s, e);
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v.length)
    e = v.length;
  while (s < e) {
    v[t++] = v[s++];
  }
};
var ec = [
  "invalid zstd data",
  "window size too large (>2046MB)",
  "invalid block type",
  "FSE accuracy too high",
  "match distance too far back",
  "unexpected EOF"
];
var err = function(ind, msg, nt) {
  var e = new Error(msg || ec[ind]);
  e.code = ind;
  if (Error.captureStackTrace)
    Error.captureStackTrace(e, err);
  if (!nt)
    throw e;
  return e;
};
var rb = function(d, b, n) {
  var i = 0, o = 0;
  for (; i < n; ++i)
    o |= d[b++] << (i << 3);
  return o;
};
var b4 = function(d, b) {
  return (d[b] | d[b + 1] << 8 | d[b + 2] << 16 | d[b + 3] << 24) >>> 0;
};
var rzfh = function(dat, w) {
  var n3 = dat[0] | dat[1] << 8 | dat[2] << 16;
  if (n3 == 3126568 && dat[3] == 253) {
    var flg = dat[4];
    var ss = flg >> 5 & 1, cc = flg >> 2 & 1, df = flg & 3, fcf = flg >> 6;
    if (flg & 8)
      err(0);
    var bt = 6 - ss;
    var db = df == 3 ? 4 : df;
    var di = rb(dat, bt, db);
    bt += db;
    var fsb = fcf ? 1 << fcf : ss;
    var fss = rb(dat, bt, fsb) + (fcf == 1 && 256);
    var ws = fss;
    if (!ss) {
      var wb = 1 << 10 + (dat[5] >> 3);
      ws = wb + (wb >> 3) * (dat[5] & 7);
    }
    if (ws > 2145386496)
      err(1);
    var buf = new u8((w == 1 ? fss || ws : w ? 0 : ws) + 12);
    buf[0] = 1, buf[4] = 4, buf[8] = 8;
    return {
      b: bt + fsb,
      y: 0,
      l: 0,
      d: di,
      w: w && w != 1 ? w : buf.subarray(12),
      e: ws,
      o: new i32(buf.buffer, 0, 3),
      u: fss,
      c: cc,
      m: Math.min(131072, ws)
    };
  } else if ((n3 >> 4 | dat[3] << 20) == 25481893) {
    return b4(dat, 4) + 8;
  }
  err(0);
};
var msb = function(val) {
  var bits = 0;
  for (; 1 << bits <= val; ++bits)
    ;
  return bits - 1;
};
var rfse = function(dat, bt, mal) {
  var tpos = (bt << 3) + 4;
  var al = (dat[bt] & 15) + 5;
  if (al > mal)
    err(3);
  var sz = 1 << al;
  var probs = sz, sym = -1, re = -1, i = -1, ht = sz;
  var buf = new ab(512 + (sz << 2));
  var freq = new i16(buf, 0, 256);
  var dstate = new u16(buf, 0, 256);
  var nstate = new u16(buf, 512, sz);
  var bb1 = 512 + (sz << 1);
  var syms = new u8(buf, bb1, sz);
  var nbits = new u8(buf, bb1 + sz);
  while (sym < 255 && probs > 0) {
    var bits = msb(probs + 1);
    var cbt = tpos >> 3;
    var msk = (1 << bits + 1) - 1;
    var val = (dat[cbt] | dat[cbt + 1] << 8 | dat[cbt + 2] << 16) >> (tpos & 7) & msk;
    var msk1fb = (1 << bits) - 1;
    var msv = msk - probs - 1;
    var sval = val & msk1fb;
    if (sval < msv)
      tpos += bits, val = sval;
    else {
      tpos += bits + 1;
      if (val > msk1fb)
        val -= msv;
    }
    freq[++sym] = --val;
    if (val == -1) {
      probs += val;
      syms[--ht] = sym;
    } else
      probs -= val;
    if (!val) {
      do {
        var rbt = tpos >> 3;
        re = (dat[rbt] | dat[rbt + 1] << 8) >> (tpos & 7) & 3;
        tpos += 2;
        sym += re;
      } while (re == 3);
    }
  }
  if (sym > 255 || probs)
    err(0);
  var sympos = 0;
  var sstep = (sz >> 1) + (sz >> 3) + 3;
  var smask = sz - 1;
  for (var s = 0; s <= sym; ++s) {
    var sf = freq[s];
    if (sf < 1) {
      dstate[s] = -sf;
      continue;
    }
    for (i = 0; i < sf; ++i) {
      syms[sympos] = s;
      do {
        sympos = sympos + sstep & smask;
      } while (sympos >= ht);
    }
  }
  if (sympos)
    err(0);
  for (i = 0; i < sz; ++i) {
    var ns = dstate[syms[i]]++;
    var nb = nbits[i] = al - msb(ns);
    nstate[i] = (ns << nb) - sz;
  }
  return [tpos + 7 >> 3, {
    b: al,
    s: syms,
    n: nbits,
    t: nstate
  }];
};
var rhu = function(dat, bt) {
  var i = 0, wc = -1;
  var buf = new u8(292), hb = dat[bt];
  var hw = buf.subarray(0, 256);
  var rc = buf.subarray(256, 268);
  var ri = new u16(buf.buffer, 268);
  if (hb < 128) {
    var _a = rfse(dat, bt + 1, 6), ebt = _a[0], fdt = _a[1];
    bt += hb;
    var epos = ebt << 3;
    var lb = dat[bt];
    if (!lb)
      err(0);
    var st1 = 0, st2 = 0, btr1 = fdt.b, btr2 = btr1;
    var fpos = (++bt << 3) - 8 + msb(lb);
    for (; ; ) {
      fpos -= btr1;
      if (fpos < epos)
        break;
      var cbt = fpos >> 3;
      st1 += (dat[cbt] | dat[cbt + 1] << 8) >> (fpos & 7) & (1 << btr1) - 1;
      hw[++wc] = fdt.s[st1];
      fpos -= btr2;
      if (fpos < epos)
        break;
      cbt = fpos >> 3;
      st2 += (dat[cbt] | dat[cbt + 1] << 8) >> (fpos & 7) & (1 << btr2) - 1;
      hw[++wc] = fdt.s[st2];
      btr1 = fdt.n[st1];
      st1 = fdt.t[st1];
      btr2 = fdt.n[st2];
      st2 = fdt.t[st2];
    }
    if (++wc > 255)
      err(0);
  } else {
    wc = hb - 127;
    for (; i < wc; i += 2) {
      var byte = dat[++bt];
      hw[i] = byte >> 4;
      hw[i + 1] = byte & 15;
    }
    ++bt;
  }
  var wes = 0;
  for (i = 0; i < wc; ++i) {
    var wt = hw[i];
    if (wt > 11)
      err(0);
    wes += wt && 1 << wt - 1;
  }
  var mb = msb(wes) + 1;
  var ts = 1 << mb;
  var rem = ts - wes;
  if (rem & rem - 1)
    err(0);
  hw[wc++] = msb(rem) + 1;
  for (i = 0; i < wc; ++i) {
    var wt = hw[i];
    ++rc[hw[i] = wt && mb + 1 - wt];
  }
  var hbuf = new u8(ts << 1);
  var syms = hbuf.subarray(0, ts), nb = hbuf.subarray(ts);
  ri[mb] = 0;
  for (i = mb; i > 0; --i) {
    var pv = ri[i];
    fill(nb, i, pv, ri[i - 1] = pv + rc[i] * (1 << mb - i));
  }
  if (ri[0] != ts)
    err(0);
  for (i = 0; i < wc; ++i) {
    var bits = hw[i];
    if (bits) {
      var code = ri[bits];
      fill(syms, i, code, ri[bits] = code + (1 << mb - bits));
    }
  }
  return [bt, {
    n: nb,
    b: mb,
    s: syms
  }];
};
var dllt = rfse(/* @__PURE__ */ new u8([
  81,
  16,
  99,
  140,
  49,
  198,
  24,
  99,
  12,
  33,
  196,
  24,
  99,
  102,
  102,
  134,
  70,
  146,
  4
]), 0, 6)[1];
var dmlt = rfse(/* @__PURE__ */ new u8([
  33,
  20,
  196,
  24,
  99,
  140,
  33,
  132,
  16,
  66,
  8,
  33,
  132,
  16,
  66,
  8,
  33,
  68,
  68,
  68,
  68,
  68,
  68,
  68,
  68,
  36,
  9
]), 0, 6)[1];
var doct = rfse(/* @__PURE__ */ new u8([
  32,
  132,
  16,
  66,
  102,
  70,
  68,
  68,
  68,
  68,
  36,
  73,
  2
]), 0, 5)[1];
var b2bl = function(b, s) {
  var len = b.length, bl = new i32(len);
  for (var i = 0; i < len; ++i) {
    bl[i] = s;
    s += 1 << b[i];
  }
  return bl;
};
var llb = /* @__PURE__ */ new u8((/* @__PURE__ */ new i32([
  0,
  0,
  0,
  0,
  16843009,
  50528770,
  134678020,
  202050057,
  269422093
])).buffer, 0, 36);
var llbl = /* @__PURE__ */ b2bl(llb, 0);
var mlb = /* @__PURE__ */ new u8((/* @__PURE__ */ new i32([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  16843009,
  50528770,
  117769220,
  185207048,
  252579084,
  16
])).buffer, 0, 53);
var mlbl = /* @__PURE__ */ b2bl(mlb, 3);
var dhu = function(dat, out, hu) {
  var len = dat.length, ss = out.length, lb = dat[len - 1], msk = (1 << hu.b) - 1, eb = -hu.b;
  if (!lb)
    err(0);
  var st = 0, btr = hu.b, pos = (len << 3) - 8 + msb(lb) - btr, i = -1;
  for (; pos > eb && i < ss; ) {
    var cbt = pos >> 3;
    var val = (dat[cbt] | dat[cbt + 1] << 8 | dat[cbt + 2] << 16) >> (pos & 7);
    st = (st << btr | val) & msk;
    out[++i] = hu.s[st];
    pos -= btr = hu.n[st];
  }
  if (pos != eb || i + 1 != ss)
    err(0);
};
var dhu4 = function(dat, out, hu) {
  var bt = 6;
  var ss = out.length, sz1 = ss + 3 >> 2, sz2 = sz1 << 1, sz3 = sz1 + sz2;
  dhu(dat.subarray(bt, bt += dat[0] | dat[1] << 8), out.subarray(0, sz1), hu);
  dhu(dat.subarray(bt, bt += dat[2] | dat[3] << 8), out.subarray(sz1, sz2), hu);
  dhu(dat.subarray(bt, bt += dat[4] | dat[5] << 8), out.subarray(sz2, sz3), hu);
  dhu(dat.subarray(bt), out.subarray(sz3), hu);
};
var rzb = function(dat, st, out) {
  var _a;
  var bt = st.b;
  var b0 = dat[bt], btype = b0 >> 1 & 3;
  st.l = b0 & 1;
  var sz = b0 >> 3 | dat[bt + 1] << 5 | dat[bt + 2] << 13;
  var ebt = (bt += 3) + sz;
  if (btype == 1) {
    if (bt >= dat.length)
      return;
    st.b = bt + 1;
    if (out) {
      fill(out, dat[bt], st.y, st.y += sz);
      return out;
    }
    return fill(new u8(sz), dat[bt]);
  }
  if (ebt > dat.length)
    return;
  if (btype == 0) {
    st.b = ebt;
    if (out) {
      out.set(dat.subarray(bt, ebt), st.y);
      st.y += sz;
      return out;
    }
    return slc(dat, bt, ebt);
  }
  if (btype == 2) {
    var b3 = dat[bt], lbt = b3 & 3, sf = b3 >> 2 & 3;
    var lss = b3 >> 4, lcs = 0, s4 = 0;
    if (lbt < 2) {
      if (sf & 1)
        lss |= dat[++bt] << 4 | (sf & 2 && dat[++bt] << 12);
      else
        lss = b3 >> 3;
    } else {
      s4 = sf;
      if (sf < 2)
        lss |= (dat[++bt] & 63) << 4, lcs = dat[bt] >> 6 | dat[++bt] << 2;
      else if (sf == 2)
        lss |= dat[++bt] << 4 | (dat[++bt] & 3) << 12, lcs = dat[bt] >> 2 | dat[++bt] << 6;
      else
        lss |= dat[++bt] << 4 | (dat[++bt] & 63) << 12, lcs = dat[bt] >> 6 | dat[++bt] << 2 | dat[++bt] << 10;
    }
    ++bt;
    var buf = out ? out.subarray(st.y, st.y + st.m) : new u8(st.m);
    var spl = buf.length - lss;
    if (lbt == 0)
      buf.set(dat.subarray(bt, bt += lss), spl);
    else if (lbt == 1)
      fill(buf, dat[bt++], spl);
    else {
      var hu = st.h;
      if (lbt == 2) {
        var hud = rhu(dat, bt);
        lcs += bt - (bt = hud[0]);
        st.h = hu = hud[1];
      } else if (!hu)
        err(0);
      (s4 ? dhu4 : dhu)(dat.subarray(bt, bt += lcs), buf.subarray(spl), hu);
    }
    var ns = dat[bt++];
    if (ns) {
      if (ns == 255)
        ns = (dat[bt++] | dat[bt++] << 8) + 32512;
      else if (ns > 127)
        ns = ns - 128 << 8 | dat[bt++];
      var scm = dat[bt++];
      if (scm & 3)
        err(0);
      var dts = [dmlt, doct, dllt];
      for (var i = 2; i > -1; --i) {
        var md = scm >> (i << 1) + 2 & 3;
        if (md == 1) {
          var rbuf = new u8([0, 0, dat[bt++]]);
          dts[i] = {
            s: rbuf.subarray(2, 3),
            n: rbuf.subarray(0, 1),
            t: new u16(rbuf.buffer, 0, 1),
            b: 0
          };
        } else if (md == 2) {
          _a = rfse(dat, bt, 9 - (i & 1)), bt = _a[0], dts[i] = _a[1];
        } else if (md == 3) {
          if (!st.t)
            err(0);
          dts[i] = st.t[i];
        }
      }
      var _b = st.t = dts, mlt = _b[0], oct = _b[1], llt = _b[2];
      var lb = dat[ebt - 1];
      if (!lb)
        err(0);
      var spos = (ebt << 3) - 8 + msb(lb) - llt.b, cbt = spos >> 3, oubt = 0;
      var lst = (dat[cbt] | dat[cbt + 1] << 8) >> (spos & 7) & (1 << llt.b) - 1;
      cbt = (spos -= oct.b) >> 3;
      var ost = (dat[cbt] | dat[cbt + 1] << 8) >> (spos & 7) & (1 << oct.b) - 1;
      cbt = (spos -= mlt.b) >> 3;
      var mst = (dat[cbt] | dat[cbt + 1] << 8) >> (spos & 7) & (1 << mlt.b) - 1;
      for (++ns; --ns; ) {
        var llc = llt.s[lst];
        var lbtr = llt.n[lst];
        var mlc = mlt.s[mst];
        var mbtr = mlt.n[mst];
        var ofc = oct.s[ost];
        var obtr = oct.n[ost];
        cbt = (spos -= ofc) >> 3;
        var ofp = 1 << ofc;
        var off = ofp + ((dat[cbt] | dat[cbt + 1] << 8 | dat[cbt + 2] << 16 | dat[cbt + 3] << 24) >>> (spos & 7) & ofp - 1);
        cbt = (spos -= mlb[mlc]) >> 3;
        var ml = mlbl[mlc] + ((dat[cbt] | dat[cbt + 1] << 8 | dat[cbt + 2] << 16) >> (spos & 7) & (1 << mlb[mlc]) - 1);
        cbt = (spos -= llb[llc]) >> 3;
        var ll = llbl[llc] + ((dat[cbt] | dat[cbt + 1] << 8 | dat[cbt + 2] << 16) >> (spos & 7) & (1 << llb[llc]) - 1);
        cbt = (spos -= lbtr) >> 3;
        lst = llt.t[lst] + ((dat[cbt] | dat[cbt + 1] << 8) >> (spos & 7) & (1 << lbtr) - 1);
        cbt = (spos -= mbtr) >> 3;
        mst = mlt.t[mst] + ((dat[cbt] | dat[cbt + 1] << 8) >> (spos & 7) & (1 << mbtr) - 1);
        cbt = (spos -= obtr) >> 3;
        ost = oct.t[ost] + ((dat[cbt] | dat[cbt + 1] << 8) >> (spos & 7) & (1 << obtr) - 1);
        if (off > 3) {
          st.o[2] = st.o[1];
          st.o[1] = st.o[0];
          st.o[0] = off -= 3;
        } else {
          var idx = off - (ll != 0);
          if (idx) {
            off = idx == 3 ? st.o[0] - 1 : st.o[idx];
            if (idx > 1)
              st.o[2] = st.o[1];
            st.o[1] = st.o[0];
            st.o[0] = off;
          } else
            off = st.o[0];
        }
        for (var i = 0; i < ll; ++i) {
          buf[oubt + i] = buf[spl + i];
        }
        oubt += ll, spl += ll;
        var stin = oubt - off;
        if (stin < 0) {
          var len = -stin;
          var bs = st.e + stin;
          if (len > ml)
            len = ml;
          for (var i = 0; i < len; ++i) {
            buf[oubt + i] = st.w[bs + i];
          }
          oubt += len, ml -= len, stin = 0;
        }
        for (var i = 0; i < ml; ++i) {
          buf[oubt + i] = buf[stin + i];
        }
        oubt += ml;
      }
      if (oubt != spl) {
        while (spl < buf.length) {
          buf[oubt++] = buf[spl++];
        }
      } else
        oubt = buf.length;
      if (out)
        st.y += oubt;
      else
        buf = slc(buf, 0, oubt);
    } else if (out) {
      st.y += lss;
      if (spl) {
        for (var i = 0; i < lss; ++i) {
          buf[i] = buf[spl + i];
        }
      }
    } else if (spl)
      buf = slc(buf, spl);
    st.b = ebt;
    return buf;
  }
  err(2);
};
var cct = function(bufs, ol) {
  if (bufs.length == 1)
    return bufs[0];
  var buf = new u8(ol);
  for (var i = 0, b = 0; i < bufs.length; ++i) {
    var chk = bufs[i];
    buf.set(chk, b);
    b += chk.length;
  }
  return buf;
};
function decompress(dat, buf) {
  var bufs = [], nb = +!buf;
  var bt = 0, ol = 0;
  for (; dat.length; ) {
    var st = rzfh(dat, nb || buf);
    if (typeof st == "object") {
      if (nb) {
        buf = null;
        if (st.w.length == st.u) {
          bufs.push(buf = st.w);
          ol += st.u;
        }
      } else {
        bufs.push(buf);
        st.e = 0;
      }
      for (; !st.l; ) {
        var blk = rzb(dat, st, buf);
        if (!blk)
          err(5);
        if (buf)
          st.e = st.y;
        else {
          bufs.push(blk);
          ol += blk.length;
          cpw(st.w, 0, blk.length);
          st.w.set(blk, st.w.length - blk.length);
        }
      }
      bt = st.b + st.c * 4;
    } else
      bt = st;
    dat = dat.subarray(bt);
  }
  return cct(bufs, ol);
}

// ../../unbobba/src/crypto.ts
if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
  throw new Error("unbobba assumes a little-endian host");
}
var SIGMA = [1634760805, 857760878, 2036477234, 1797285236];
function initState(key, nonce) {
  if (key.length !== 32) throw new Error("ChaCha20 key must be 32 bytes");
  if (nonce.length !== 12) throw new Error("ChaCha20 nonce must be 12 bytes");
  const s = new Uint32Array(16);
  const kv = new DataView(key.buffer, key.byteOffset, 32);
  const nv = new DataView(nonce.buffer, nonce.byteOffset, 12);
  s.set(SIGMA, 0);
  for (let i = 0; i < 8; i++) s[4 + i] = kv.getUint32(i * 4, true);
  for (let i = 0; i < 3; i++) s[13 + i] = nv.getUint32(i * 4, true);
  return s;
}
function block(s, counter, out) {
  let x0 = s[0], x1 = s[1], x2 = s[2], x3 = s[3], x4 = s[4], x5 = s[5], x6 = s[6], x7 = s[7];
  let x8 = s[8], x9 = s[9], x10 = s[10], x11 = s[11], x12 = counter >>> 0, x13 = s[13], x14 = s[14], x15 = s[15];
  for (let r = 0; r < 10; r++) {
    x0 = x0 + x4 | 0;
    x12 ^= x0;
    x12 = x12 << 16 | x12 >>> 16;
    x8 = x8 + x12 | 0;
    x4 ^= x8;
    x4 = x4 << 12 | x4 >>> 20;
    x0 = x0 + x4 | 0;
    x12 ^= x0;
    x12 = x12 << 8 | x12 >>> 24;
    x8 = x8 + x12 | 0;
    x4 ^= x8;
    x4 = x4 << 7 | x4 >>> 25;
    x1 = x1 + x5 | 0;
    x13 ^= x1;
    x13 = x13 << 16 | x13 >>> 16;
    x9 = x9 + x13 | 0;
    x5 ^= x9;
    x5 = x5 << 12 | x5 >>> 20;
    x1 = x1 + x5 | 0;
    x13 ^= x1;
    x13 = x13 << 8 | x13 >>> 24;
    x9 = x9 + x13 | 0;
    x5 ^= x9;
    x5 = x5 << 7 | x5 >>> 25;
    x2 = x2 + x6 | 0;
    x14 ^= x2;
    x14 = x14 << 16 | x14 >>> 16;
    x10 = x10 + x14 | 0;
    x6 ^= x10;
    x6 = x6 << 12 | x6 >>> 20;
    x2 = x2 + x6 | 0;
    x14 ^= x2;
    x14 = x14 << 8 | x14 >>> 24;
    x10 = x10 + x14 | 0;
    x6 ^= x10;
    x6 = x6 << 7 | x6 >>> 25;
    x3 = x3 + x7 | 0;
    x15 ^= x3;
    x15 = x15 << 16 | x15 >>> 16;
    x11 = x11 + x15 | 0;
    x7 ^= x11;
    x7 = x7 << 12 | x7 >>> 20;
    x3 = x3 + x7 | 0;
    x15 ^= x3;
    x15 = x15 << 8 | x15 >>> 24;
    x11 = x11 + x15 | 0;
    x7 ^= x11;
    x7 = x7 << 7 | x7 >>> 25;
    x0 = x0 + x5 | 0;
    x15 ^= x0;
    x15 = x15 << 16 | x15 >>> 16;
    x10 = x10 + x15 | 0;
    x5 ^= x10;
    x5 = x5 << 12 | x5 >>> 20;
    x0 = x0 + x5 | 0;
    x15 ^= x0;
    x15 = x15 << 8 | x15 >>> 24;
    x10 = x10 + x15 | 0;
    x5 ^= x10;
    x5 = x5 << 7 | x5 >>> 25;
    x1 = x1 + x6 | 0;
    x12 ^= x1;
    x12 = x12 << 16 | x12 >>> 16;
    x11 = x11 + x12 | 0;
    x6 ^= x11;
    x6 = x6 << 12 | x6 >>> 20;
    x1 = x1 + x6 | 0;
    x12 ^= x1;
    x12 = x12 << 8 | x12 >>> 24;
    x11 = x11 + x12 | 0;
    x6 ^= x11;
    x6 = x6 << 7 | x6 >>> 25;
    x2 = x2 + x7 | 0;
    x13 ^= x2;
    x13 = x13 << 16 | x13 >>> 16;
    x8 = x8 + x13 | 0;
    x7 ^= x8;
    x7 = x7 << 12 | x7 >>> 20;
    x2 = x2 + x7 | 0;
    x13 ^= x2;
    x13 = x13 << 8 | x13 >>> 24;
    x8 = x8 + x13 | 0;
    x7 ^= x8;
    x7 = x7 << 7 | x7 >>> 25;
    x3 = x3 + x4 | 0;
    x14 ^= x3;
    x14 = x14 << 16 | x14 >>> 16;
    x9 = x9 + x14 | 0;
    x4 ^= x9;
    x4 = x4 << 12 | x4 >>> 20;
    x3 = x3 + x4 | 0;
    x14 ^= x3;
    x14 = x14 << 8 | x14 >>> 24;
    x9 = x9 + x14 | 0;
    x4 ^= x9;
    x4 = x4 << 7 | x4 >>> 25;
  }
  out[0] = x0 + s[0];
  out[1] = x1 + s[1];
  out[2] = x2 + s[2];
  out[3] = x3 + s[3];
  out[4] = x4 + s[4];
  out[5] = x5 + s[5];
  out[6] = x6 + s[6];
  out[7] = x7 + s[7];
  out[8] = x8 + s[8];
  out[9] = x9 + s[9];
  out[10] = x10 + s[10];
  out[11] = x11 + s[11];
  out[12] = x12 + counter;
  out[13] = x13 + s[13];
  out[14] = x14 + s[14];
  out[15] = x15 + s[15];
}
var PORTABLE = process.env.UNBOBBA_PORTABLE === "1";
var NATIVE_CHACHA = !PORTABLE && getCiphers().includes("chacha20");
function chacha20Xor(key, nonce, data, position = 0, backend = "auto") {
  const first = Math.floor(position / 64);
  const skip = position % 64;
  if (NATIVE_CHACHA && backend === "auto") {
    const iv = Buffer.alloc(16);
    iv.writeUInt32LE(first, 0);
    Buffer.from(nonce).copy(iv, 4);
    const c = createCipheriv("chacha20", key, iv);
    if (skip) c.update(Buffer.alloc(skip));
    return c.update(data);
  }
  const s = initState(key, nonce);
  const ks = new Uint32Array(16);
  const ksBytes = new Uint8Array(ks.buffer);
  const out = Buffer.allocUnsafe(data.length);
  let ctr = first, i = 0, k = skip;
  block(s, ctr++, ks);
  for (; i < data.length && k < 64; i++, k++) out[i] = data[i] ^ ksBytes[k];
  const aligned = (data.byteOffset + i & 3) === 0 && (out.byteOffset + i & 3) === 0;
  const din = aligned ? new Uint32Array(data.buffer, data.byteOffset + i, data.length - i >>> 2) : null;
  const dout = aligned ? new Uint32Array(out.buffer, out.byteOffset + i, data.length - i >>> 2) : null;
  let w = 0;
  while (data.length - i >= 64) {
    block(s, ctr++, ks);
    if (din && dout) {
      for (let j = 0; j < 16; j++, w++) dout[w] = din[w] ^ ks[j];
    } else {
      for (let j = 0; j < 64; j++) out[i + j] = data[i + j] ^ ksBytes[j];
    }
    i += 64;
  }
  if (i < data.length) {
    block(s, ctr++, ks);
    for (let j = 0; i < data.length; i++, j++) out[i] = data[i] ^ ksBytes[j];
  }
  return out;
}
function xor(a, b) {
  const n = Math.min(a.length, b.length);
  const out = Buffer.allocUnsafe(n);
  for (let i = 0; i < n; i++) out[i] = a[i] ^ b[i];
  return out;
}
function hmacSha256(key, msg) {
  return createHmac("sha256", key).update(msg).digest();
}
function derive(blobA, blobB, label, n) {
  const parts = [];
  for (let i = 0; i < Math.ceil(n / 32); i++) {
    parts.push(hmacSha256(blobA.subarray(0, 32), Buffer.concat([label, Buffer.from([i])])));
  }
  return xor(Buffer.concat(parts).subarray(0, n), blobB.subarray(0, n));
}
function cb1Keystream(passphrase, nonce, start, n) {
  if (n <= 0) return Buffer.alloc(0);
  const first = Math.floor(start / 32), last = Math.floor((start + n - 1) / 32);
  const msg = Buffer.alloc(passphrase.length + nonce.length + 8);
  Buffer.from(passphrase).copy(msg, 0);
  Buffer.from(nonce).copy(msg, passphrase.length);
  const at = passphrase.length + nonce.length;
  const ks = Buffer.allocUnsafe((last - first + 1) * 32);
  for (let i = first; i <= last; i++) {
    msg.writeBigUInt64BE(BigInt(i), at);
    createHash("sha256").update(msg).digest().copy(ks, (i - first) * 32);
  }
  const from = start - first * 32;
  return ks.subarray(from, from + n);
}
var nativeZstd = PORTABLE ? void 0 : zlib.zstdDecompressSync;
function unzstd(data) {
  if (nativeZstd) return nativeZstd(data);
  const out = decompress(data);
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}

// ../../unbobba/src/client.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import * as path from "node:path";
async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}
async function walk(dir, accept) {
  let names;
  try {
    names = await readdir(dir, { recursive: true });
  } catch {
    return [];
  }
  return names.filter((n) => accept(path.basename(n))).map((n) => path.join(dir, n)).sort();
}
function castFiles(client) {
  return walk(path.join(client, "client-data", "casts"), (n) => n.endsWith(".hcb"));
}
async function buildName(client) {
  try {
    const text = await readFile(path.join(client, "embedded_tls_identity_manifest.json"), "utf8");
    return /build-([a-z0-9-]+)/.exec(text)?.[1] ?? null;
  } catch {
    return null;
  }
}
async function findClients(paths) {
  const seen = [];
  for (const raw of paths) {
    const p = path.resolve(raw);
    const hits = await exists(path.join(p, "habbo_client.exe")) ? [p] : (await walk(p, (n) => n === "habbo_client.exe")).map((x) => path.dirname(x)).sort();
    for (const h of hits) if (!seen.includes(h)) seen.push(h);
  }
  return seen;
}
function steamRoots() {
  const home = homedir();
  if (process.platform === "win32") {
    return [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].filter((p) => !!p).map((p) => path.join(p, "Steam"));
  }
  if (process.platform === "darwin") return [path.join(home, "Library", "Application Support", "Steam")];
  return [
    path.join(home, ".steam", "steam"),
    path.join(home, ".local", "share", "Steam"),
    path.join(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
    // Flatpak
    path.join(home, "snap", "steam", "common", ".local", "share", "Steam")
  ];
}
function parseLibraryFolders(vdf) {
  return [...vdf.matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, "$1"));
}
var ORIGINS_APP_ID = 3809900;
var ORIGINS_FOLDERS = ["Habbo Hotel Origins", "Habbo Origins"];
function parseInstallDir(acf) {
  const name = /"installdir"\s+"((?:[^"\\]|\\.)*)"/i.exec(acf)?.[1]?.replace(/\\(.)/g, "$1").trim();
  return name && name !== "." && name !== ".." && !/[\\/:]/.test(name) ? name : null;
}
async function steamGameFolders(roots = steamRoots()) {
  const libraries = [];
  for (const root of roots) {
    libraries.push(root);
    try {
      libraries.push(...parseLibraryFolders(await readFile(path.join(root, "steamapps", "libraryfolders.vdf"), "utf8")));
    } catch {
    }
  }
  const folders = /* @__PURE__ */ new Set();
  for (const library of new Set(libraries.map((l) => path.resolve(l)))) {
    const steamapps = path.join(library, "steamapps");
    let installDir = null;
    try {
      installDir = parseInstallDir(await readFile(path.join(steamapps, `appmanifest_${ORIGINS_APP_ID}.acf`), "utf8"));
    } catch {
    }
    for (const name of [...installDir ? [installDir] : [], ...ORIGINS_FOLDERS]) folders.add(path.join(steamapps, "common", name));
  }
  return [...folders];
}

// ../../unbobba/src/portable.ts
var ILLEGAL = /[<>:"|?*\\\x00-\x1f]/;
var DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
function segmentProblem(name) {
  if (!name) return "empty name";
  if (ILLEGAL.test(name)) return "character not allowed on Windows";
  if (/[. ]$/.test(name)) return "ends in a dot or space (Windows drops it)";
  if (DEVICE.test(name)) return "Windows device name";
  if (Buffer.byteLength(name) > 255) return "longer than 255 bytes";
  return null;
}
function portabilityProblems(paths) {
  const out = [];
  const seen = /* @__PURE__ */ new Map();
  for (const p of paths) {
    for (const seg of p.split("/")) {
      const why = segmentProblem(seg);
      if (why) out.push(`${p}: ${why}`);
    }
    const k = p.toLowerCase();
    const prev = seen.get(k);
    if (prev !== void 0 && prev !== p) out.push(`${p}: same name as ${prev} on case-insensitive filesystems`);
    else if (prev === p) out.push(`${p}: written twice`);
    seen.set(k, p);
  }
  return out;
}

// ../../unbobba/src/lingo/image.ts
var IMAGE_MAGIC = "HLSI";
var HEADER_SIZE = 56;
var BINARY = {
  32: "+",
  33: "-",
  34: "*",
  35: "/",
  36: "mod",
  37: "&",
  38: "&&",
  39: "=",
  40: "<>",
  41: "<",
  42: "<=",
  43: ">",
  44: ">=",
  45: "and",
  46: "or",
  47: "contains",
  48: "starts"
};
var PUT_MODES = { 0: null, 5: "into", 6: "after", 7: "before" };
function isScriptImage(raw) {
  return raw.length >= HEADER_SIZE && Buffer.from(raw.subarray(0, 4)).toString("latin1") === IMAGE_MAGIC;
}
var Reader = class _Reader {
  constructor(buf, pos, end) {
    this.buf = buf;
    this.pos = pos;
    this.end = end;
  }
  buf;
  pos;
  end;
  fail(what) {
    throw new Error(`script image: ${what} at ${this.pos}`);
  }
  byte() {
    if (this.pos >= this.end) this.fail("read past the end");
    return this.buf[this.pos++];
  }
  uint() {
    let n = 0, scale = 1;
    for (let i = 0; i < 7; i++) {
      const b = this.byte();
      n += (b & 127) * scale;
      if (b < 128) return n;
      scale *= 128;
    }
    return this.fail("bad varint");
  }
  int() {
    const z = this.uint();
    return z % 2 ? -(z + 1) / 2 : z / 2;
  }
  take(n) {
    if (this.pos + n > this.end) this.fail("read past the end");
    return this.buf.subarray(this.pos, this.pos += n);
  }
  list(read) {
    const n = this.uint();
    if (n > this.end - this.pos) this.fail(`bad count ${n}`);
    return Array.from({ length: n }, read);
  }
  section() {
    const n = this.take(4).readUInt32LE(0);
    const start = this.pos;
    this.take(n);
    return new _Reader(this.buf, start, start + n);
  }
  done(what) {
    if (this.pos !== this.end) this.fail(`${this.end - this.pos} bytes left in ${what}`);
  }
};
var CodeReader = class {
  constructor(r, strings, floats, locals) {
    this.r = r;
    this.strings = strings;
    this.floats = floats;
    this.locals = locals;
  }
  r;
  strings;
  floats;
  locals;
  line = 0;
  str() {
    return this.strings[this.r.uint()] ?? this.r.fail("string index out of range");
  }
  local() {
    return this.locals[this.r.uint()] ?? this.r.fail("local slot out of range");
  }
  /** A loop variable: slot * 2 + 1, or string index * 2 for a property or global. */
  variable() {
    const n = this.r.uint();
    return (n % 2 ? this.locals[(n - 1) / 2] : this.strings[n / 2]) ?? this.r.fail("loop variable out of range");
  }
  exprs = () => this.r.list(this.expr);
  body = () => this.r.list(this.stmt);
  stmt = () => {
    const line = ++this.line;
    const { r, expr: expr2, exprs, body } = this;
    const tag = r.byte();
    switch (tag) {
      case 1:
        return { kind: "assignment", target: expr2(), value: expr2(), line };
      case 2:
        return { kind: "call", expression: expr2(), line };
      case 3:
        return { kind: "if", condition: expr2(), thenBranch: body(), elseBranch: null, line };
      case 4:
        return { kind: "if", condition: expr2(), thenBranch: body(), elseBranch: body(), line };
      case 5:
        return { kind: "repeatWhile", condition: expr2(), body: body(), line };
      case 6:
      case 7:
        return { kind: "repeatWith", variable: this.variable(), start: expr2(), end: expr2(), descending: tag === 7, body: body(), line };
      case 8:
        return { kind: "repeatWithIn", variable: this.variable(), list: expr2(), body: body(), line };
      case 10:
      case 11: {
        const subject = expr2();
        const branches = r.list(() => ({ labels: exprs(), body: body(), line }));
        return { kind: "case", subject, branches, otherwise: tag === 11 ? body() : null, line };
      }
      case 12: {
        const m = r.byte();
        const mode = PUT_MODES[m];
        if (mode === void 0) r.fail(`unknown put mode ${m}`);
        return { kind: "put", values: exprs(), mode, target: mode ? expr2() : null, line };
      }
      case 13: {
        const [value = null, ...extra] = exprs();
        return { kind: "return", value, extra, line };
      }
      case 16:
        return { kind: "exit", line };
      case 17:
        return { kind: "exitRepeat", line };
      case 18:
        return { kind: "nextRepeat", line };
      case 19:
        return { kind: "global", names: r.list(() => this.str()), line };
      default:
        return r.fail(`unknown statement tag 0x${tag.toString(16)}`);
    }
  };
  expr = () => {
    const line = this.line;
    const { r, expr: expr2, exprs } = this;
    const tag = r.byte();
    if (tag >= 128) return { kind: "integer", value: tag & 127, line };
    const operator = BINARY[tag];
    if (operator) return { kind: "binary", operator, left: expr2(), right: expr2(), line };
    switch (tag) {
      case 1:
        return { kind: "integer", value: r.int(), line };
      case 2:
        return { kind: "float", value: this.floats[r.uint()] ?? r.fail("float index out of range"), line };
      case 3:
        return { kind: "string", value: this.str(), line };
      case 4:
        return { kind: "symbol", name: this.str(), line };
      case 5:
        return { kind: "identifier", name: this.local(), line };
      case 6:
        return { kind: "identifier", name: this.str(), line };
      case 7:
        return { kind: "list", elements: exprs(), line };
      case 8:
        return { kind: "propertyList", entries: r.list(() => ({ key: expr2(), value: expr2() })), line };
      case 9:
        return { kind: "paren", expression: expr2(), line };
      case 10:
        return { kind: "callExpression", callee: this.str(), arguments: exprs(), line };
      case 11: {
        const method = this.str();
        return { kind: "methodCall", receiver: expr2(), method, arguments: exprs(), line };
      }
      case 12: {
        const property = this.str();
        return { kind: "propertyAccess", receiver: expr2(), property, line };
      }
      case 13:
        return { kind: "index", receiver: expr2(), indices: exprs(), rangeEnd: null, line };
      case 14:
        return { kind: "index", receiver: expr2(), indices: [expr2()], rangeEnd: expr2(), line };
      case 15:
        return { kind: "the", property: this.str(), line };
      case 16:
        return { kind: "theOf", property: this.str(), object: expr2(), line };
      case 17:
        return { kind: "objectRef", refType: this.str(), id: expr2(), castLib: null, line };
      case 19:
        return { kind: "chunk", chunkType: this.str(), start: expr2(), end: null, source: expr2(), line };
      case 20:
        return { kind: "chunk", chunkType: this.str(), start: expr2(), end: expr2(), source: expr2(), line };
      case 21:
        return { kind: "countOf", chunkType: this.str(), source: null, line };
      case 22:
        return { kind: "countOf", chunkType: this.str(), source: expr2(), line };
      case 23:
        return { kind: "lastChunk", chunkType: this.str(), source: expr2(), line };
      case 26:
        return { kind: "unary", operator: "not", operand: expr2(), line };
      case 27:
        return { kind: "unary", operator: "-", operand: expr2(), line };
      default:
        return r.fail(`unknown expression tag 0x${tag.toString(16)}`);
    }
  };
};
function slotNames(type, parameters, slots, taken) {
  const free = (name) => taken.has(name) ? free(`${name}_`) : name;
  return Array.from({ length: slots }, (_, i) => i === 0 && parameters > 0 && type !== "movie" ? "me" : free(i < parameters ? `arg${i + 1}` : `loc${i - parameters + 1}`));
}
function decodeScriptImage(raw) {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (!isScriptImage(buf)) throw new Error("not a script image");
  const version = buf.readUInt32LE(4);
  if (version !== 1) throw new Error(`script image: unknown version ${version}`);
  if (buf.readUInt32LE(8) !== buf.length) throw new Error(`script image: size ${buf.length} != ${buf.readUInt32LE(8)}`);
  const file = new Reader(buf, HEADER_SIZE, buf.length);
  const s = file.section();
  const strings = s.list(() => s.take(s.uint()).toString("utf8"));
  s.done("strings");
  const f = file.section();
  const floats = f.list(() => f.take(8).readDoubleLE(0));
  f.done("floats");
  const x = file.section();
  const str = () => strings[x.uint()] ?? x.fail("string index out of range");
  const index = x.list(() => {
    const script = { name: str(), type: str(), movie: str(), castType: str(), memberNumber: x.int() };
    const flags = x.uint();
    if (flags) x.fail(`unknown script flags ${flags}`);
    return {
      ...script,
      properties: x.list(str),
      globals: x.list(str),
      handlers: x.list(() => ({ name: str(), parameters: x.int(), slots: x.uint(), size: x.uint() }))
    };
  });
  x.done("scripts");
  const code = file.section();
  file.done("the image");
  const taken = new Set(strings.map((n) => n.toLowerCase()));
  const scripts = index.map(({ handlers, ...script }) => ({
    key: `${script.movie}__${script.castType}__${script.type}_${script.memberNumber}`,
    ...script,
    handlers: handlers.map((h) => {
      if (h.parameters < 0 || h.parameters > h.slots || h.slots > 65535) code.fail(`bad slots for ${script.name}.${h.name}`);
      const start = code.pos;
      code.take(h.size);
      const r = new Reader(buf, start, start + h.size);
      const names = slotNames(script.type, h.parameters, h.slots, taken);
      try {
        const body = new CodeReader(r, strings, floats, names).body();
        r.done("the handler");
        return { kind: "handler", name: h.name, parameters: names.slice(0, h.parameters), body, line: 0 };
      } catch (e) {
        throw new Error(`${script.name}.${h.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    })
  }));
  code.done("code");
  return { version: 1, sourceHash: buf.toString("hex", 24, 56), scripts };
}

// ../../unbobba/src/formats.ts
var CB2_MAGIC = "HABBOCB2";
var CB1_MAGIC = "HABBOCB1";
var ZSTD_MAGIC = Buffer.from([40, 181, 47, 253]);
var PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function castFormat(head) {
  const m = Buffer.from(head.subarray(0, 8)).toString("latin1");
  return m === CB2_MAGIC || m === CB1_MAGIC ? m : null;
}
function decodeCastCb2(raw, keys) {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (buf.toString("latin1", 0, 8) !== CB2_MAGIC) throw new Error("not a HABBOCB2 cast");
  const kid = buf[8];
  const key = keys.get(kid);
  if (!key) throw new Error(`no key for key ID ${kid}`);
  const nonce = buf.subarray(12, 24);
  const stored = buf.readUInt32BE(24);
  const unpacked = buf.readUInt32BE(28);
  const pt = chacha20Xor(key, nonce, buf.subarray(32), 32);
  if (pt.toString("latin1", 0, 4) !== "HCH2") throw new Error("bad table magic");
  const tableRaw = unzstd(pt.subarray(4, stored));
  if (tableRaw.length !== unpacked) throw new Error(`table size ${tableRaw.length} != ${unpacked}`);
  const table = JSON.parse(tableRaw.toString("utf8"));
  return { format: "HABBOCB2", table, data: pt.subarray(stored) };
}
function readCb1Header(raw) {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (buf.toString("latin1", 0, 8) !== CB1_MAGIC) throw new Error("not a HABBOCB1 cast");
  const hl = buf.readUInt32BE(8);
  return { headerLength: hl, table: JSON.parse(buf.toString("utf8", 12, 12 + hl)) };
}
function decodeCastCb1(raw, passphrase) {
  const { headerLength, table } = readCb1Header(raw);
  const enc = raw.subarray(12 + headerLength);
  const ks = cb1Keystream(Buffer.from(passphrase), Buffer.from(table.nonce, "hex"), 0, enc.length);
  return { format: "HABBOCB1", table, data: xor(enc, ks) };
}
function decodeCast(raw, km) {
  const f = castFormat(raw);
  if (f === "HABBOCB2") return decodeCastCb2(raw, km.keys);
  if (f === "HABBOCB1") {
    if (!km.cb1Passphrase) throw new Error("HABBOCB1 cast but no passphrase");
    return decodeCastCb1(raw, km.cb1Passphrase);
  }
  throw new Error("not a Keystone cast");
}
var MEMBER_EXT = {
  png: ".png",
  ink8: ".ink8.png",
  ink36: ".ink36.png",
  text: ".txt",
  idx: ".idx",
  ls: ".ls"
  // Lingo source, in HABBOCB1 casts
};
function castMembers(cast) {
  let end = 0;
  const out = [];
  for (const a of cast.table.assets) {
    const parts = a.id.split("/");
    let path7;
    if (parts.length === 3) {
      path7 = `${parts[1]}/${parts[2]}.mask`;
    } else {
      const file = parts[parts.length - 1];
      const ext = MEMBER_EXT[file] ?? "." + file;
      path7 = [...parts.slice(1, -2), parts[parts.length - 2] + ext].join("/");
    }
    out.push({ id: a.id, path: path7, bytes: cast.data.subarray(a.offset, a.offset + a.length) });
    end = Math.max(end, a.offset + a.length);
  }
  if (end !== cast.data.length) throw new Error(`assets cover ${end} of ${cast.data.length} data bytes`);
  return out;
}
function readRuntimePackHeader(raw) {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = buf.toString("latin1", 0, 4);
  const ver = buf.readUInt32LE(4);
  const count = buf.readUInt32LE(12);
  if (magic !== "HPAK" || ver !== 1 && ver !== 2) throw new Error(`unknown pack ${JSON.stringify(magic)} v${ver}`);
  let p = 16, keyId = null, nonce = null;
  if (ver === 2) {
    keyId = buf.readUInt32LE(16);
    nonce = buf.subarray(20, 32);
    p = 32;
  }
  const entries = [];
  for (let i = 0; i < count; i++) {
    const n = buf.readUInt16LE(p);
    const name = buf.toString("utf8", p + 2, p + 2 + n);
    p += 2 + n;
    const [offset, stored, unpacked, codec] = [0, 8, 16, 24].map((o) => Number(buf.readBigUInt64LE(p + o)));
    p += 32;
    entries.push({ name, offset, stored, unpacked, codec });
  }
  return { version: ver, keyId, nonce, entries };
}
function decodeRuntimePack(raw, keys) {
  const info = readRuntimePackHeader(raw);
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  let key;
  if (info.version === 2) {
    key = keys.get(info.keyId);
    if (!key) throw new Error(`no key for runtime.pack key ID ${info.keyId}`);
  }
  const out = /* @__PURE__ */ new Map();
  for (const e of info.entries) {
    if (e.codec !== 1 && e.codec !== 2) throw new Error(`${e.name}: unknown codec ${e.codec}`);
    const slice = buf.subarray(e.offset, e.offset + e.stored);
    const body = unzstd(key ? chacha20Xor(key, info.nonce, slice, e.offset) : slice);
    if (body.length !== e.unpacked) throw new Error(`${e.name}: ${body.length} != ${e.unpacked}`);
    out.set(e.name, e.codec === 2 ? Buffer.from(JSON.stringify(decodeScriptImage(body))) : body);
  }
  return out;
}
function cb2Opens(key, nonce, head) {
  const pt = chacha20Xor(key, nonce, head.subarray(0, 8), 32, "js");
  return pt.toString("latin1", 0, 4) === "HCH2" && pt.subarray(4, 8).equals(ZSTD_MAGIC);
}

// ../../unbobba/src/keys.ts
import { createHash as createHash2 } from "node:crypto";
import { open, readFile as readFile2 } from "node:fs/promises";
import * as path2 from "node:path";
var LABEL_RE = /habbo-asset-keyring:(\d+)\0/g;
var CB1_PREFIX = "habbo-origins-local-packed-cast-key-v";
async function readCastProbe(file) {
  const fh = await open(file, "r");
  try {
    const head = Buffer.alloc(40);
    const { bytesRead } = await fh.read(head, 0, 40, 0);
    const magic = head.toString("latin1", 0, 8);
    if (magic === "HABBOCB2" && bytesRead >= 40) {
      return { format: "HABBOCB2", keyId: head[8], nonce: Buffer.from(head.subarray(12, 24)), head: Buffer.from(head.subarray(32, 40)) };
    }
    if (magic === "HABBOCB1") {
      const hl = head.readUInt32BE(8);
      const hdrBuf = Buffer.alloc(12 + hl);
      await fh.read(hdrBuf, 0, hdrBuf.length, 0);
      const { table } = readCb1Header(hdrBuf);
      const c = { format: "HABBOCB1", nonce: Buffer.from(table.nonce, "hex"), probe: null };
      for (const a of table.assets) {
        if (a.id.endsWith("/png") && a.length >= 8) {
          const b = Buffer.alloc(8);
          await fh.read(b, 0, 8, 12 + hl + a.offset);
          c.probe = { offset: a.offset, bytes: b };
          break;
        }
      }
      return c;
    }
    return null;
  } finally {
    await fh.close();
  }
}
function cb1Opens(passphrase, c) {
  if (!c.probe) return null;
  const ks = cb1Keystream(Buffer.from(passphrase), c.nonce, c.probe.offset, 8);
  return xor(c.probe.bytes, ks).equals(PNG_SIGNATURE);
}
function findCb1Passphrase(probes, learned) {
  const first = probes.find((c) => c.probe);
  if (!first) return null;
  const cands = [...learned, ...Array.from({ length: 9 }, (_, i) => CB1_PREFIX + (i + 1))];
  return cands.find((p) => cb1Opens(p, first)) ?? null;
}
function findLabels(pe) {
  const { va, bytes } = pe.section(".rdata");
  const text = bytes.toString("latin1");
  const out = /* @__PURE__ */ new Map();
  for (const m of text.matchAll(LABEL_RE)) out.set(Number(m[1]), va + m.index);
  return out;
}
function candidateBlobs(pe, labels, radius = 1024) {
  const vas = [...labels.values()];
  const lo = Math.min(...vas) - radius, hi = Math.max(...vas) + radius;
  const cands = /* @__PURE__ */ new Set();
  for (const name of [".rdata", ".data"]) {
    if (!pe.sections.has(name)) continue;
    const { bytes } = pe.section(name);
    for (let o = 0; o + 8 <= bytes.length; o += 8) {
      const ptr = bytes.readUInt32LE(o + 4) * 4294967296 + bytes.readUInt32LE(o);
      if (lo <= ptr && ptr < hi) cands.add(ptr);
    }
  }
  for (let va = Math.floor(lo / 16) * 16; va < hi; va += 16) cands.add(va);
  const out = /* @__PURE__ */ new Map();
  for (const va of [...cands].sort((a, b) => a - b)) {
    const b = pe.read(va, 64);
    if (b && new Set(b.subarray(0, 32)).size >= 20) out.set(va, b);
  }
  return out;
}
function findKey(label, probe, blobs) {
  for (const [vaA, a] of blobs) {
    const mac = hmacSha256(a.subarray(0, 32), Buffer.concat([label, Buffer.from([0])]));
    for (const [vaB, b] of blobs) {
      if (vaA === vaB) continue;
      const key = xor(mac, b.subarray(0, 32));
      if (cb2Opens(key, probe.nonce, probe.head)) return [key, vaA, vaB];
    }
  }
  return null;
}
function decodePassphrase(label, blobs, minLen = 16) {
  let best = null;
  for (const [vaA, a] of blobs) {
    for (const [vaB, b] of blobs) {
      if (vaA === vaB) continue;
      let limit = Math.min(b.length, 64);
      while (limit > 0 && b[limit - 1] === 0) limit--;
      const out = derive(a, b, label, limit);
      let n = 0;
      while (n < out.length && out[n] >= 32 && out[n] < 127) n++;
      if (n >= minLen && (best === null || n > best[0].length)) best = [out.toString("latin1", 0, n), vaA, vaB];
    }
  }
  return best;
}
var hex = (n) => "0x" + n.toString(16);
async function analyzeClient(client, opts = {}) {
  const learned = opts.learned ?? [];
  const exe = path2.join(client, "habbo_client.exe");
  const exeData = await readFile2(exe);
  const res = {
    client: path2.relative(opts.relativeTo ?? process.cwd(), client) || ".",
    build: await buildName(client),
    exeSha256: createHash2("sha256").update(exeData).digest("hex"),
    castFormats: [],
    castCount: 0,
    status: ""
  };
  const casts = /* @__PURE__ */ new Map();
  for (const f of await castFiles(client)) {
    const p = await readCastProbe(f);
    if (p) casts.set(path2.relative(client, f), p);
  }
  const formats = [...new Set([...casts.values()].map((c) => c.format))].sort();
  res.castFormats = formats;
  res.castCount = casts.size;
  if (!formats.length) {
    res.status = "no casts found";
    return res;
  }
  const problems = [];
  if (formats.includes("HABBOCB1")) {
    const cb1 = [...casts].filter((e) => e[1].format === "HABBOCB1");
    const pp = findCb1Passphrase(cb1.map((e) => e[1]), learned);
    if (pp) {
      const checks = cb1.map(([p, c]) => [p, cb1Opens(pp, c)]);
      res.cb1 = {
        passphrase: pp,
        encoding: "xor-sha256-v1",
        castsVerified: checks.filter(([, v]) => v === true).length,
        castsUnverifiable: checks.filter(([, v]) => v === null).length,
        castsFailed: checks.filter(([, v]) => v === false).map(([p]) => p)
      };
      if (res.cb1.castsFailed.length) problems.push("HABBOCB1 casts");
    } else {
      res.cb1 = { error: "no passphrase found", casts: cb1.length };
      problems.push("HABBOCB1 key");
    }
  }
  if (!formats.includes("HABBOCB2")) {
    res.status = problems.length ? "partial: " + problems.join(", ") : "ok";
    return res;
  }
  const pe = new PE(exeData);
  const labels = findLabels(pe);
  if (!labels.size) {
    res.status = "no habbo-asset-keyring labels in exe; scheme changed";
    return res;
  }
  const blobs = candidateBlobs(pe, labels);
  const byId = /* @__PURE__ */ new Map();
  for (const [p, c] of casts) {
    if (c.format !== "HABBOCB2") continue;
    if (!byId.has(c.keyId)) byId.set(c.keyId, []);
    byId.get(c.keyId).push([p, c]);
  }
  res.keys = {};
  for (const kid of [.../* @__PURE__ */ new Set([...byId.keys(), ...labels.keys()])].sort((a, b) => a - b)) {
    const label = Buffer.from(`habbo-asset-keyring:${kid}`, "latin1");
    const entry = { label: label.toString("latin1"), labelVa: labels.has(kid) ? hex(labels.get(kid)) : null };
    const users = byId.get(kid);
    if (users) {
      const found = labels.has(kid) ? findKey(label, users[0][1], blobs) : null;
      if (found) {
        const [key, vaA, vaB] = found;
        const ok = users.filter(([, c]) => cb2Opens(key, c.nonce, c.head));
        const bad = users.filter(([, c]) => !cb2Opens(key, c.nonce, c.head)).map(([p]) => p);
        Object.assign(entry, { key: key.toString("hex"), blobA: hex(vaA), blobB: hex(vaB), castsVerified: ok.length, castsFailed: bad });
      } else {
        entry.error = "no key found" + (labels.has(kid) ? "" : " (label missing from exe)");
        entry.casts = users.length;
      }
    } else {
      const pp = decodePassphrase(label, blobs);
      if (pp) {
        Object.assign(entry, {
          passphrase: pp[0],
          blobA: hex(pp[1]),
          blobB: hex(pp[2]),
          note: "no casts use this ID; decoded as printable text, unverified"
        });
        if (!learned.includes(pp[0])) learned.push(pp[0]);
      } else {
        entry.note = "no casts use this ID and it does not decode to text";
      }
    }
    res.keys[String(kid)] = entry;
  }
  const failed = Object.entries(res.keys).filter(([, e]) => e.error || e.castsFailed?.length).map(([k]) => k);
  if (failed.length) problems.push("key IDs " + failed.join(", "));
  res.status = problems.length ? "partial: " + problems.join(", ") : "ok";
  return res;
}
function keyMaterial(res) {
  const keys = /* @__PURE__ */ new Map();
  for (const [k, e] of Object.entries(res.keys ?? {})) if (e.key) keys.set(Number(k), Buffer.from(e.key, "hex"));
  return { keys, cb1Passphrase: res.cb1?.passphrase ?? null };
}

// ../../unbobba/src/extract.ts
import { mkdir, readFile as readFile3, writeFile } from "node:fs/promises";
import * as path3 from "node:path";
async function writeCast(castPath, cast, outDir, problems) {
  const name = path3.basename(castPath).replace(/\.[^.]*$/, "");
  const castDir = path3.join(outDir, name);
  const members = castMembers(cast);
  const bad = portabilityProblems([name, ...members.map((m) => `${name}/${m.path}`)]);
  if (bad.length) problems?.(bad);
  await mkdir(castDir, { recursive: true });
  await writeFile(path3.join(castDir, "_table.json"), JSON.stringify(cast.table, null, 1), "utf8");
  for (const m of members) {
    const dest = path3.join(castDir, ...m.path.split("/"));
    await mkdir(path3.dirname(dest), { recursive: true });
    await writeFile(dest, m.bytes);
  }
  return members.length;
}
async function writeRuntimePack(entries, outDir) {
  await mkdir(outDir, { recursive: true });
  const result = {};
  for (const [name, body] of entries) {
    await writeFile(path3.join(outDir, name + ".json"), body);
    result[name] = body.length;
  }
  return result;
}
async function extractClient(client, res, outRoot, opts = {}) {
  const km = keyMaterial(res);
  const out = opts.dir ?? path3.join(outRoot, res.build ?? path3.basename(client));
  if (!km.keys.size && !km.cb1Passphrase) return { dir: out, casts: 0, members: 0, failed: {}, error: "no keys" };
  const only = opts.only ?? [];
  const summary = { dir: out, casts: 0, members: 0, failed: {} };
  const files = (await castFiles(client)).filter((p) => !only.length || only.some((o) => path3.basename(p).includes(o)));
  for (const [i, p] of files.entries()) {
    opts.onProgress?.({ stage: "cast", file: p, index: i, total: files.length });
    try {
      const raw = await readFile3(p);
      const f = castFormat(raw);
      if (!(f === "HABBOCB2" && km.keys.size) && !(f === "HABBOCB1" && km.cb1Passphrase)) continue;
      summary.members += await writeCast(p, decodeCast(raw, km), path3.join(out, "casts"), (bad) => {
        (summary.nonPortable ??= {})[path3.relative(client, p)] = bad;
      });
      summary.casts++;
    } catch (e) {
      summary.failed[path3.relative(client, p)] = e instanceof Error ? e.message : String(e);
    }
  }
  if (!only.length) {
    let raw = null;
    try {
      raw = await readFile3(path3.join(client, "runtime.pack"));
    } catch {
    }
    if (raw) {
      opts.onProgress?.({ stage: "runtime-pack" });
      try {
        summary.runtimePack = await writeRuntimePack(decodeRuntimePack(raw, km.keys), path3.join(out, "runtime-pack"));
      } catch (e) {
        summary.failed["runtime.pack"] = e instanceof Error ? e.message : String(e);
      }
    }
  }
  return summary;
}

// ../../unbobba/src/lingo/print.ts
function pyFloat(v) {
  if (Number.isNaN(v)) return "nan";
  if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
  if (v === 0) return Object.is(v, -0) ? "-0.0" : "0.0";
  const [mant, expStr] = v.toExponential().split("e");
  const exp = Number(expStr);
  if (exp < -4 || exp >= 16) {
    return `${mant}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  const neg = mant.startsWith("-");
  const digits = mant.replace("-", "").replace(".", "");
  let s;
  if (exp >= 0) {
    s = digits.length > exp + 1 ? `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}` : digits.padEnd(exp + 1, "0") + ".0";
  } else {
    s = "0." + "0".repeat(-exp - 1) + digits;
  }
  return (neg ? "-" : "") + s;
}
function pyStr(v) {
  if (v === null || v === void 0) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : pyFloat(v);
  return String(v);
}
var truthy = (v) => !(v === null || v === void 0 || v === false || v === 0 || v === "" || Array.isArray(v) && v.length === 0 || typeof v === "object" && Object.keys(v).length === 0);
function litStr(s) {
  const parts = s.split('"');
  return parts.length > 1 ? parts.map((p) => `"${p}"`).join(" & QUOTE & ") : `"${s}"`;
}
function args(a) {
  return (a ?? []).map(expr).join(", ");
}
function expr(n) {
  if (n === null || n === void 0) return "VOID";
  if (typeof n !== "object" || Array.isArray(n)) return pyStr(n);
  switch (n.kind) {
    case "identifier":
      return n.name;
    case "integer":
      return pyStr(n.value);
    case "float":
      return typeof n.value === "number" ? pyFloat(n.value) : pyStr(n.value);
    case "string":
      return litStr(n.value);
    case "symbol":
      return "#" + n.name;
    case "paren":
      return "(" + expr(n.expression) + ")";
    case "unary":
      return (n.operator === "not" ? "not " : n.operator) + expr(n.operand);
    case "binary":
      return `${expr(n.left)} ${n.operator} ${expr(n.right)}`;
    case "callExpression":
      return `${n.callee}(${args(n.arguments)})`;
    case "methodCall":
      return `${expr(n.receiver)}.${n.method}(${args(n.arguments)})`;
    case "propertyAccess":
      return `${expr(n.receiver)}.${n.property}`;
    case "index": {
      const r = expr(n.receiver) + "[" + n.indices.map(expr).join(", ");
      return r + (truthy(n.rangeEnd) ? ".." + expr(n.rangeEnd) : "") + "]";
    }
    case "list":
      return "[" + args(n.elements) + "]";
    case "propertyList": {
      if (!n.entries.length) return "[:]";
      const out = n.entries.map((e) => {
        if (e && typeof e === "object" && !Array.isArray(e) && ("key" in e || "value" in e)) return `${expr(e.key)}: ${expr(e.value)}`;
        if (Array.isArray(e) && e.length === 2) return `${expr(e[0])}: ${expr(e[1])}`;
        return "\xAB?entry\xBB";
      });
      return "[" + out.join(", ") + "]";
    }
    case "the":
      return "the " + n.property;
    case "theOf":
      return `the ${n.property} of ${expr(n.object)}`;
    case "objectRef": {
      const s = `${n.refType}(${expr(n.id)}`;
      return s + (truthy(n.castLib) ? `, ${expr(n.castLib)})` : ")");
    }
    case "chunk": {
      let s = `${n.chunkType} ${expr(n.start)}`;
      if (truthy(n.end)) s += ` to ${expr(n.end)}`;
      return s + ` of ${expr(n.source)}`;
    }
    case "countOf":
      return `the number of ${n.chunkType}s` + (truthy(n.source) ? ` in ${expr(n.source)}` : "");
    case "lastChunk":
      return `the last ${n.chunkType} of ${expr(n.source)}`;
    default:
      return `\xAB?${pyStr(n.kind)}\xBB`;
  }
}
function block2(stmts, ind) {
  const out = [];
  for (const s of stmts ?? []) out.push(...stmt(s, ind));
  return out;
}
function stmt(n, ind) {
  const p = "  ".repeat(ind);
  switch (n.kind) {
    case "assignment":
      return [`${p}${expr(n.target)} = ${expr(n.value)}`];
    case "call":
      return [p + expr(n.expression)];
    case "return":
      return [p + "return" + (truthy(n.value) ? " " + expr(n.value) : "")];
    case "if": {
      const out = [`${p}if ${expr(n.condition)} then`, ...block2(n.thenBranch, ind + 1)];
      let eb = n.elseBranch;
      while (truthy(eb) && eb.length === 1 && eb[0]?.kind === "if") {
        const e = eb[0];
        out.push(`${p}else if ${expr(e.condition)} then`, ...block2(e.thenBranch, ind + 1));
        eb = e.elseBranch;
      }
      if (truthy(eb)) out.push(p + "else", ...block2(eb, ind + 1));
      return [...out, p + "end if"];
    }
    case "case": {
      const out = [`${p}case ${expr(n.subject)} of`];
      for (const b of n.branches) out.push(`${p}  ${b.labels.map(expr).join(", ")}:`, ...block2(b.body, ind + 2));
      if (truthy(n.otherwise)) out.push(p + "  otherwise:", ...block2(n.otherwise, ind + 2));
      return [...out, p + "end case"];
    }
    case "repeatWith": {
      const d = truthy(n.descending) ? " down" : "";
      return [`${p}repeat with ${n.variable} = ${expr(n.start)}${d} to ${expr(n.end)}`, ...block2(n.body, ind + 1), p + "end repeat"];
    }
    case "repeatWithIn":
      return [`${p}repeat with ${n.variable} in ${expr(n.list)}`, ...block2(n.body, ind + 1), p + "end repeat"];
    case "repeatWhile":
      return [`${p}repeat while ${expr(n.condition)}`, ...block2(n.body, ind + 1), p + "end repeat"];
    case "nextRepeat":
      return [p + "next repeat"];
    case "exitRepeat":
      return [p + "exit repeat"];
    case "exit":
      return [p + "exit"];
    case "global":
      return [p + "global " + n.names.join(", ")];
    case "put": {
      let s = p + "put " + args(n.values);
      if (truthy(n.mode)) s += ` ${n.mode} ${expr(n.target)}`;
      return [s];
    }
    default:
      return [p + expr(n)];
  }
}
function scriptSource(s, handlerFilter) {
  const out = [`-- ${s.movie} / ${pyStr(s.name)}  (${s.type}, member ${pyStr(s.memberNumber)})`];
  if (s.properties?.length) out.push("property " + s.properties.join(", "));
  if (s.globals?.length) out.push("global " + s.globals.join(", "));
  for (const h of s.handlers) {
    if (handlerFilter && !h.name.toLowerCase().includes(handlerFilter.toLowerCase())) continue;
    out.push("", `on ${h.name} ${h.parameters.join(", ")}`.trimEnd(), ...block2(h.body, 1), "end");
  }
  return out.join("\n");
}
function scriptFiles(scripts) {
  const files = /* @__PURE__ */ new Map();
  for (const s of scripts) {
    let fn = (s.name || s.key).replace(/[^\p{L}\p{N}_ .-]/gu, "_").replace(/^[ .]+|[ .]+$/g, "") || s.key;
    if (segmentProblem(`${fn}.ls`)) fn = `_${fn}`;
    const p = `${s.movie}/${fn}.ls`;
    const k = p.toLowerCase();
    if (!files.has(k)) files.set(k, { path: p, sources: [] });
    files.get(k).sources.push(scriptSource(s));
  }
  return new Map([...files.values()].map((f) => [f.path, f.sources.join("\n\n") + "\n"]));
}

// ../../unbobba/src/store.ts
import { mkdir as mkdir2, readdir as readdir2, readFile as readFile4, rename, writeFile as writeFile2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import * as path4 from "node:path";
var GAME = "origins";
var REVISION_MANIFEST = "unbobba.json";
var SELECTED_CLIENT = "selected-client.json";
function unbobbaHome() {
  return process.env.UNBOBBA_HOME || path4.join(homedir2(), ".unbobba");
}
function clientsRoot(home = unbobbaHome()) {
  return path4.join(home, "client", GAME);
}
function revisionDir(revision, home = unbobbaHome()) {
  return path4.join(clientsRoot(home), revision);
}
async function writeJsonAtomic(file, value) {
  await mkdir2(path4.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile2(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  await rename(tmp, file);
}
async function readJson(file) {
  try {
    return JSON.parse(await readFile4(file, "utf8"));
  } catch {
    return null;
  }
}
function readRevision(revision, home = unbobbaHome()) {
  return readJson(path4.join(revisionDir(revision, home), REVISION_MANIFEST));
}
async function listRevisions(home = unbobbaHome()) {
  let names = [];
  try {
    names = await readdir2(clientsRoot(home));
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    const m = await readRevision(n, home);
    if (m?.format === "unbobba-client") out.push(m);
  }
  return out.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
}
function readSelected(home = unbobbaHome()) {
  return readJson(path4.join(clientsRoot(home), SELECTED_CLIENT));
}
async function selectClient(revision, entryMovie = null, home = unbobbaHome()) {
  const m = await readRevision(revision, home);
  if (!m) throw new Error(`no imported revision ${revision} in ${clientsRoot(home)}`);
  if (entryMovie && !m.entryMovies.some((e) => e.name === entryMovie)) {
    throw new Error(`${revision} has no entry movie ${entryMovie} (has ${m.entryMovies.map((e) => e.name).join(", ")})`);
  }
  const sel = {
    format: "unbobba-selected-client",
    version: 1,
    game: GAME,
    revision,
    entryMovie: entryMovie ?? m.entryMovies.find((e) => e.default)?.name ?? m.entryMovies[0]?.name ?? null,
    selectedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  await writeJsonAtomic(path4.join(clientsRoot(home), SELECTED_CLIENT), sel);
  return sel;
}

// ../../unbobba/src/import.ts
import { cp, mkdir as mkdir4, readFile as readFile6, writeFile as writeFile4 } from "node:fs/promises";
import * as path6 from "node:path";

// ../../unbobba/src/sulek.ts
import { access, mkdir as mkdir3, readdir as readdir3, readFile as readFile5, writeFile as writeFile3 } from "node:fs/promises";
import * as path5 from "node:path";
var SULEK_API = process.env.UNBOBBA_SULEK_API || "https://api.sulek.dev";
var SOURCE_FILE = "unbobba-source.json";
async function readClientSource(client) {
  try {
    const doc = JSON.parse(await readFile5(path5.join(client, SOURCE_FILE), "utf8"));
    return doc.format === "unbobba-source" ? doc : null;
  } catch {
    return null;
  }
}
var KEYSTONE_STEAM = {
  appId: 3809900,
  depotId: 3809901,
  branch: "beta",
  branchPassword: process.env.UNBOBBA_STEAM_BRANCH_PASSWORD || "habbokeystone"
};

// ../../unbobba/src/version.ts
var UNBOBBA_VERSION = "0.2.0";

// ../../unbobba/src/import.ts
async function steamBuild(client) {
  try {
    return (await readFile6(path6.join(client, "client-data", "config", "steam_build.txt"), "utf8")).trim() || null;
  } catch {
    return null;
  }
}
async function chooseRevision(keys, home) {
  const base = keys.build ?? `exe-${keys.exeSha256.slice(0, 12)}`;
  const existing = await readRevision(base, home);
  return !existing || existing.exeSha256 === keys.exeSha256 ? base : `${base}-${keys.exeSha256.slice(0, 8)}`;
}
var SKIP = (src) => {
  const b = path6.basename(src);
  return !b.startsWith(".") && !b.endsWith(".hcb");
};
async function copyClientFiles(client, dest) {
  for (const rel of ["client-data/movie.json", "client-data/cast-index.json", "client-data/config", "client-data/media", "resources"]) {
    const from = path6.join(client, ...rel.split("/"));
    try {
      await cp(from, path6.join(dest, ...rel.split("/")), { recursive: true, filter: SKIP, force: true });
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
}
function* walk2(node) {
  if (Array.isArray(node)) {
    for (const n of node) yield* walk2(n);
  } else if (node && typeof node === "object") {
    yield node;
    for (const v of Object.values(node)) if (v && typeof v === "object") yield* walk2(v);
  }
}
var isStage = (n) => n?.kind === "the" && String(n.property).toLowerCase() === "stage";
var intArg = (n) => n?.kind === "integer" ? n.value : null;
function stageFromLingo(scripts) {
  let found = null;
  for (const s of scripts) {
    for (const n of walk2(s.handlers)) {
      if (n.kind !== "assignment" || n.target?.kind !== "propertyAccess") continue;
      if (String(n.target.property).toLowerCase() !== "drawrect") continue;
      const recv = n.target.receiver?.kind === "paren" ? n.target.receiver.expression : n.target.receiver;
      if (!isStage(recv) || n.value?.kind !== "callExpression" || String(n.value.callee).toLowerCase() !== "rect") continue;
      const [l, t, r, b] = (n.value.arguments ?? []).map(intArg);
      if (l != null && t != null && r != null && b != null && r > l && b > t) found = { width: r - l, height: b - t };
    }
  }
  return found;
}
function versionCheckFromLingo(scripts) {
  for (const s of scripts) {
    for (const n of walk2(s.handlers)) {
      if (n.kind !== "methodCall" && n.kind !== "callExpression") continue;
      const name = String(n.kind === "methodCall" ? n.method : n.callee).toLowerCase();
      const [first, second] = n.arguments ?? [];
      if (name !== "send" || first?.kind !== "string" || first.value !== "VERSIONCHECK") continue;
      for (const e of second?.kind === "propertyList" ? second.entries : []) {
        if (e?.key?.kind === "symbol" && String(e.key.name).toLowerCase() === "integer" && e.value?.kind === "integer") {
          return e.value.value;
        }
      }
    }
  }
  return null;
}
async function writeEntryMovies(dir, scripts) {
  const movie = JSON.parse(await readFile6(path6.join(dir, "client", "client-data", "movie.json"), "utf8"));
  const internal = movie.casts.find((c) => c.name.toLowerCase() === "internal");
  const defaultName = internal?.definition?.id ?? null;
  const names = [.../* @__PURE__ */ new Set([
    ...defaultName ? [defaultName] : [],
    ...scripts.filter((s) => s.castType === "Internal").map((s) => s.movie)
  ])];
  const out = [];
  await mkdir4(path6.join(dir, "movies"), { recursive: true });
  for (const name of names) {
    const fromLingo = stageFromLingo(scripts.filter((s) => s.castType === "Internal" && s.movie === name));
    const stage = { width: movie.stage?.width ?? 0, height: movie.stage?.height ?? 0 };
    const display = fromLingo ?? stage;
    const variant = structuredClone(movie);
    variant.display = { width: display.width, height: display.height };
    for (const c of variant.casts) {
      if (c.name.toLowerCase() === "internal") c.definition = { ...c.definition, bundle: `casts/${name}.hcb`, id: name };
    }
    const rel = `movies/${name}.json`;
    await writeFile4(path6.join(dir, ...rel.split("/")), JSON.stringify(variant, null, 1) + "\n", "utf8");
    out.push({
      name,
      movie: rel,
      internalCast: `casts/${name}`,
      stage,
      display,
      displaySource: fromLingo ? "lingo" : "stage",
      default: name === defaultName
    });
  }
  return out;
}
async function importClient(client, opts = {}) {
  const home = opts.home ?? unbobbaHome();
  opts.onProgress?.({ stage: "keys" });
  const keys = await analyzeClient(path6.resolve(client), { learned: opts.learned, relativeTo: path6.resolve(client, "..") });
  if (!keys.keys && !keys.cb1?.passphrase) throw new Error(`${client}: ${keys.status}`);
  const revision = await chooseRevision(keys, home);
  const dir = revisionDir(revision, home);
  await mkdir4(dir, { recursive: true });
  const x = await extractClient(client, keys, dir, { dir, onProgress: opts.onProgress });
  if (x.error) throw new Error(`${client}: ${x.error}`);
  if (x.failed["runtime.pack"]) throw new Error(`${client}: runtime.pack: ${x.failed["runtime.pack"]}`);
  opts.onProgress?.({ stage: "client-files" });
  await copyClientFiles(client, path6.join(dir, "client"));
  const scriptsDoc = JSON.parse(await readFile6(path6.join(dir, "runtime-pack", "scripts.json"), "utf8"));
  opts.onProgress?.({ stage: "movies" });
  const entryMovies = await writeEntryMovies(dir, scriptsDoc.scripts);
  if (opts.lingo) {
    opts.onProgress?.({ stage: "lingo" });
    for (const [rel, text] of scriptFiles(scriptsDoc.scripts)) {
      const dest = path6.join(dir, "lingo", ...rel.split("/"));
      await mkdir4(path6.dirname(dest), { recursive: true });
      await writeFile4(dest, text, "utf8");
    }
  }
  await writeJsonAtomic(path6.join(dir, "keys.json"), { ...keys, extract: x });
  const release = await readClientSource(client);
  const manifest = {
    format: "unbobba-client",
    version: 1,
    game: GAME,
    revision,
    build: keys.build,
    exeSha256: keys.exeSha256,
    steamBuild: await steamBuild(client) ?? (release?.steam ? String(release.steam.buildId) : null),
    versionCheck: versionCheckFromLingo(scriptsDoc.scripts),
    castFormats: keys.castFormats,
    importedAt: (/* @__PURE__ */ new Date()).toISOString(),
    unbobbaVersion: UNBOBBA_VERSION,
    source: { path: path6.resolve(client), ...release ? { release } : {} },
    entryMovies,
    counts: {
      casts: x.casts,
      members: x.members,
      scripts: scriptsDoc.scripts.length,
      handlers: scriptsDoc.scripts.reduce((n, s) => n + s.handlers.length, 0)
    },
    runtimePack: x.runtimePack ?? {},
    failed: x.failed,
    layout: {
      casts: "casts",
      runtimePack: "runtime-pack",
      scripts: "runtime-pack/scripts.json",
      client: "client",
      movies: "movies",
      lingo: opts.lingo ? "lingo" : null
    }
  };
  await writeJsonAtomic(path6.join(dir, REVISION_MANIFEST), manifest);
  const shouldSelect = opts.select ?? !await readSelected(home);
  if (shouldSelect) await selectClient(revision, null, home);
  return { dir, manifest, keys, selected: shouldSelect };
}

// ../../unbobba/src/furniture.ts
var FURNITURE_BASE = process.env.UNBOBBA_FURNITURE_BASE || "https://images.habbo.com/habbo-origins/keystone/";
var PNG = Buffer.from([137, 80, 78, 71]);

// scripts/unbobba-import.mjs
var send = (event) => process.stdout.write(`${JSON.stringify(event)}
`);
var exeOf = (client) => join7(client, "habbo_client.exe");
async function newestClient(clients) {
  const dated = await Promise.all(clients.map(async (client) => ({ client, at: (await stat2(exeOf(client))).mtimeMs })));
  return dated.sort((a, b) => b.at - a.at)[0]?.client;
}
async function decodedRevision(client) {
  const exeSha256 = createHash3("sha256").update(await readFile7(exeOf(client))).digest("hex");
  return (await listRevisions()).find((m) => m.exeSha256 === exeSha256 && m.unbobbaVersion === UNBOBBA_VERSION && !Object.keys(m.failed).length && [m.layout.scripts, m.layout.casts, m.layout.client].every((rel) => existsSync(join7(revisionDir(m.revision), rel))));
}
try {
  send({ type: "progress", message: "Looking for Habbo Origins in your Steam libraries", percent: 1 });
  const given = process.argv[2];
  const client = await newestClient(await findClients(given ? [given] : await steamGameFolders()));
  if (!client && given) throw new Error(`No habbo_client.exe under ${given}`);
  if (!client) throw new Error("Habbo Origins was not found in any Steam library on this PC. Install it in Steam, then try again.");
  const existing = await decodedRevision(client);
  if (existing) {
    if ((await readSelected())?.revision !== existing.revision) await selectClient(existing.revision);
    send({ type: "done", revision: existing.revision, reused: true, failed: {} });
  } else {
    let last = 0;
    const { manifest } = await importClient(client, {
      select: true,
      onProgress: (p) => {
        if (p.stage !== "cast") return send({ type: "progress", message: `Decoding Steam client: ${p.stage}`, percent: Math.max(2, last) });
        const percent = 2 + Math.round(90 * (p.index + 1) / p.total);
        if (percent === last) return;
        last = percent;
        send({ type: "progress", message: `Decoding Steam client (${p.index + 1}/${p.total}) ${basename5(p.file)}`, percent });
      }
    });
    send({ type: "done", revision: manifest.revision, reused: false, failed: manifest.failed });
  }
} catch (error) {
  send({ type: "error", message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
