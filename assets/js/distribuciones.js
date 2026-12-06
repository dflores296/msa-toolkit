/* ==========================================================================
 * distribuciones.js -- Identificacion de distribucion (Minitab: Individual
 * Distribution Identification). Modulo puro, sin DOM: corre igual en el
 * navegador y en Node.
 *
 * Que hace
 *   Ajusta por maxima verosimilitud seis distribuciones a una columna de
 *   datos -normal, lognormal, Weibull, gamma, exponencial y logistica- y la
 *   transformacion Box-Cox, y para cada una publica:
 *     - los parametros,
 *     - el estadistico de Anderson-Darling (AD) y su valor p,
 *     - el AIC (2k - 2 lnL): premia el ajuste y castiga parametros de mas.
 *
 * Valores p
 *   - Normal, lognormal y Box-Cox: formula de D'Agostino y Stephens (1986),
 *     la de nortest::ad.test y Minitab para la normal.
 *   - Weibull, gamma, exponencial y logistica: por simulacion. Se generan
 *     MC_SAMPLES muestras del modelo ajustado, se reajusta cada una y se
 *     cuenta que fraccion da un AD tan grande como el observado. Es el metodo
 *     de scipy.stats.goodness_of_fit; la semilla sale de los datos, asi que
 *     el mismo archivo da siempre el mismo p.
 *
 * Lo que no dice
 *   El AIC mas bajo elige la mejor candidata ENTRE LAS COMPARADAS. No prueba
 *   que esa distribucion describa bien las colas, que es justo lo que importa
 *   cerca de los limites de especificacion.
 * ========================================================================== */
(function (global) {
  'use strict';

  var S = global.MSAStats;
  var MC_SAMPLES = 1000;
  var ALPHA = 0.05;

  /* ---------------------------------------------------------------- util */
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
  function mean(a) { return sum(a) / a.length; }
  function sdUnbiased(a, m) {
    var s = 0; for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }
  function sdMle(a, m) {
    var s = 0; for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / a.length);
  }
  function clampP(f) { return Math.min(Math.max(f, 1e-300), 1 - 1e-16); }

  /* Generador con semilla (mulberry32): mismos datos, mismos valores p. */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seedOf(values) {
    var h = 2166136261;
    for (var i = 0; i < values.length; i++) {
      var s = String(values[i]);
      for (var j = 0; j < s.length; j++) { h ^= s.charCodeAt(j); h = Math.imul(h, 16777619); }
    }
    return h >>> 0;
  }
  function uniform01(r) { var u = r(); return u <= 0 ? 1e-12 : (u >= 1 ? 1 - 1e-12 : u); }
  function stdNormal(r) {
    return Math.sqrt(-2 * Math.log(uniform01(r))) * Math.cos(2 * Math.PI * r());
  }
  /* Gamma(k, 1) por Marsaglia y Tsang; para k < 1, el truco de U^(1/k). */
  function stdGamma(r, k) {
    if (k < 1) return stdGamma(r, k + 1) * Math.pow(uniform01(r), 1 / k);
    var d = k - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      var x, v;
      do { x = stdNormal(r); v = 1 + c * x; } while (v <= 0);
      v = v * v * v;
      var u = uniform01(r);
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }

  /* Digamma y trigamma: recurrencia hasta x >= 6 y serie asintotica. */
  function digamma(x) {
    var r = 0;
    while (x < 6) { r -= 1 / x; x += 1; }
    var f = 1 / (x * x);
    return r + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
  }
  function trigamma(x) {
    var r = 0;
    while (x < 6) { r += 1 / (x * x); x += 1; }
    var f = 1 / (x * x);
    return r + 1 / x + f / 2 + (1 / (x * x * x)) * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30)));
  }

  /* Cuantil de la gamma(k, 1): Wilson-Hilferty como arranque y Newton. */
  function gammaInv(p, k) {
    if (p <= 0) return 0;
    var z = S.normalInv(p);
    var x = k * Math.pow(1 - 1 / (9 * k) + z / (3 * Math.sqrt(k)), 3);
    if (!(x > 0)) x = Math.max(1e-8, Math.pow(p * Math.exp(S.logGamma(k + 1)), 1 / k));
    for (var i = 0; i < 100; i++) {
      var f = S.gammaP(k, x) - p;
      var d = Math.exp((k - 1) * Math.log(x) - x - S.logGamma(k));
      if (!(d > 0)) break;
      var nx = x - f / d;
      if (nx <= 0) nx = x / 2;
      if (Math.abs(nx - x) < 1e-12 * Math.max(1, x)) { x = nx; break; }
      x = nx;
    }
    return x;
  }

  /* Nelder-Mead minimo para la logistica (dos parametros). */
  function nelderMead(f, x0, step) {
    var n = x0.length, pts = [x0.slice()];
    for (var i = 0; i < n; i++) { var p = x0.slice(); p[i] += step[i]; pts.push(p); }
    var vals = pts.map(f);
    for (var it = 0; it < 2000; it++) {
      var idx = vals.map(function (v, j) { return j; }).sort(function (a, b) { return vals[a] - vals[b]; });
      pts = idx.map(function (j) { return pts[j]; }); vals = idx.map(function (j) { return vals[j]; });
      if (Math.abs(vals[n] - vals[0]) < 1e-12 * (1 + Math.abs(vals[0]))) break;
      var c = new Array(n).fill(0);
      for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) c[b] += pts[a][b] / n;
      var refl = c.map(function (ci, b) { return ci + (ci - pts[n][b]); }), fr = f(refl);
      if (fr < vals[0]) {
        var exp = c.map(function (ci, b) { return ci + 2 * (ci - pts[n][b]); }), fe = f(exp);
        if (fe < fr) { pts[n] = exp; vals[n] = fe; } else { pts[n] = refl; vals[n] = fr; }
      } else if (fr < vals[n - 1]) { pts[n] = refl; vals[n] = fr; }
      else {
        var con = c.map(function (ci, b) { return ci + 0.5 * (pts[n][b] - ci); }), fc = f(con);
        if (fc < vals[n]) { pts[n] = con; vals[n] = fc; }
        else {
          for (var s = 1; s <= n; s++) {
            pts[s] = pts[s].map(function (v, b) { return pts[0][b] + 0.5 * (v - pts[0][b]); });
            vals[s] = f(pts[s]);
          }
        }
      }
    }
    var best = 0;
    for (var k = 1; k <= n; k++) if (vals[k] < vals[best]) best = k;
    return pts[best];
  }

  /* ------------------------------------------------------- distribuciones
   * Cada familia: fit(x) -> modelo { params, logL, cdf, quantile, pdf } o
   * null si los datos no estan en su dominio. sample(m, n, r) genera datos
   * del modelo para el valor p por simulacion. */
  function model(o) { return o; }

  var FAMILIES = {
    normal: {
      name: 'Normal', positive: false, k: 2,
      fit: function (x) {
        var m = mean(x), s = sdUnbiased(x, m), sm = sdMle(x, m);
        if (!(s > 0)) return null;
        var n = x.length;
        return model({
          params: [{ name: 'Media', value: m }, { name: 'Desv. est.', value: s }],
          logL: -n / 2 * Math.log(2 * Math.PI * sm * sm) - n / 2,
          cdf: function (v) { return S.normalCDF((v - m) / s); },
          quantile: function (p) { return m + s * S.normalInv(p); },
          pdf: function (v) { var z = (v - m) / s; return Math.exp(-z * z / 2) / (s * Math.sqrt(2 * Math.PI)); }
        });
      }
    },
    lognormal: {
      name: 'Lognormal', positive: true, k: 2,
      fit: function (x) {
        var l = x.map(Math.log), m = mean(l), s = sdUnbiased(l, m), sm = sdMle(l, m);
        if (!(s > 0)) return null;
        var n = x.length, sl = sum(l);
        return model({
          params: [{ name: 'Ubicación (media de ln)', value: m }, { name: 'Escala (desv. de ln)', value: s }],
          logL: -n / 2 * Math.log(2 * Math.PI * sm * sm) - n / 2 - sl,
          cdf: function (v) { return v <= 0 ? 0 : S.normalCDF((Math.log(v) - m) / s); },
          quantile: function (p) { return Math.exp(m + s * S.normalInv(p)); },
          pdf: function (v) {
            if (v <= 0) return 0;
            var z = (Math.log(v) - m) / s;
            return Math.exp(-z * z / 2) / (v * s * Math.sqrt(2 * Math.PI));
          }
        });
      }
    },
    weibull: {
      name: 'Weibull', positive: true, k: 2,
      fit: function (x) {
        var n = x.length, l = x.map(Math.log), ml = mean(l);
        var g = function (k) {
          var a = 0, b = 0;
          for (var i = 0; i < n; i++) { var xk = Math.pow(x[i], k); a += xk * l[i]; b += xk; }
          return a / b - 1 / k - ml;
        };
        /* g crece con k. Newton desde el arranque de momentos de ln x; si se
           sale o no converge, biseccion en log k entre 0.02 y 200. */
        var sdl = sdUnbiased(l, ml), k = sdl > 0 ? 1.2825 / sdl : 1, ok = false;
        for (var it = 0; it < 50 && isFinite(k) && k > 0; it++) {
          var a = 0, b = 0, c = 0;
          for (var i = 0; i < n; i++) { var xk = Math.pow(x[i], k); a += xk * l[i]; b += xk; c += xk * l[i] * l[i]; }
          var gv = a / b - 1 / k - ml, dg = (c * b - a * a) / (b * b) + 1 / (k * k);
          var nk = k - gv / dg;
          if (!(nk > 0)) break;
          if (Math.abs(nk - k) < 1e-12 * k) { k = nk; ok = true; break; }
          k = nk;
        }
        if (!ok) {
          var lo = Math.log(0.02), hi = Math.log(200);
          if (g(Math.exp(lo)) > 0 || g(Math.exp(hi)) < 0) return null;
          for (var it2 = 0; it2 < 200; it2++) {
            var mid = (lo + hi) / 2;
            if (g(Math.exp(mid)) > 0) hi = mid; else lo = mid;
            if (hi - lo < 1e-13) break;
          }
          k = Math.exp((lo + hi) / 2);
        }
        var sk = 0;
        for (var j = 0; j < n; j++) sk += Math.pow(x[j], k);
        var lam = Math.pow(sk / n, 1 / k);
        var ll = n * Math.log(k) - n * k * Math.log(lam) + (k - 1) * sum(l) - sk / Math.pow(lam, k);
        return model({
          params: [{ name: 'Forma', value: k }, { name: 'Escala', value: lam }],
          shape: k, scale: lam, logL: ll,
          cdf: function (v) { return v <= 0 ? 0 : 1 - Math.exp(-Math.pow(v / lam, k)); },
          quantile: function (p) { return lam * Math.pow(-Math.log(1 - p), 1 / k); },
          pdf: function (v) { return v <= 0 ? 0 : (k / lam) * Math.pow(v / lam, k - 1) * Math.exp(-Math.pow(v / lam, k)); }
        });
      },
      sample: function (m, n, r) {
        var out = []; for (var i = 0; i < n; i++) out.push(m.scale * Math.pow(-Math.log(uniform01(r)), 1 / m.shape));
        return out;
      }
    },
    gamma: {
      name: 'Gamma', positive: true, k: 2,
      fit: function (x) {
        var n = x.length, m = mean(x), l = x.map(Math.log), s = Math.log(m) - mean(l);
        if (!(s > 0)) return null;
        var k = (3 - s + Math.sqrt((s - 3) * (s - 3) + 24 * s)) / (12 * s);
        for (var it = 0; it < 100; it++) {
          var f = Math.log(k) - digamma(k) - s, d = 1 / k - trigamma(k);
          var nk = k - f / d;
          if (nk <= 0) nk = k / 2;
          if (Math.abs(nk - k) < 1e-12 * k) { k = nk; break; }
          k = nk;
        }
        var th = m / k;
        var ll = (k - 1) * sum(l) - n * k * Math.log(th) - n * S.logGamma(k) - sum(x) / th;
        return model({
          params: [{ name: 'Forma', value: k }, { name: 'Escala', value: th }],
          shape: k, scale: th, logL: ll,
          cdf: function (v) { return v <= 0 ? 0 : S.gammaP(k, v / th); },
          quantile: function (p) { return th * gammaInv(p, k); },
          pdf: function (v) {
            return v <= 0 ? 0 : Math.exp((k - 1) * Math.log(v) - v / th - S.logGamma(k) - k * Math.log(th));
          }
        });
      },
      sample: function (m, n, r) {
        var out = []; for (var i = 0; i < n; i++) out.push(m.scale * stdGamma(r, m.shape));
        return out;
      }
    },
    exponential: {
      name: 'Exponencial', positive: true, k: 1,
      fit: function (x) {
        var n = x.length, th = mean(x);
        if (!(th > 0)) return null;
        return model({
          params: [{ name: 'Escala (media)', value: th }],
          scale: th, logL: -n * Math.log(th) - n,
          cdf: function (v) { return v <= 0 ? 0 : 1 - Math.exp(-v / th); },
          quantile: function (p) { return -th * Math.log(1 - p); },
          pdf: function (v) { return v < 0 ? 0 : Math.exp(-v / th) / th; }
        });
      },
      sample: function (m, n, r) {
        var out = []; for (var i = 0; i < n; i++) out.push(-m.scale * Math.log(uniform01(r)));
        return out;
      }
    },
    logistic: {
      name: 'Logística', positive: false, k: 2,
      fit: function (x) {
        var n = x.length, m0 = mean(x), s0 = sdUnbiased(x, m0) * Math.sqrt(3) / Math.PI;
        if (!(s0 > 0)) return null;
        var nll = function (p) {
          var mu = p[0], s = Math.exp(p[1]), t = 0;
          for (var i = 0; i < n; i++) {
            var z = (x[i] - mu) / s;
            // ln f = -z - ln s - 2 ln(1 + e^-z), escrito estable para z negativos
            t += (z >= 0 ? -z - 2 * Math.log1p(Math.exp(-z)) : z - 2 * Math.log1p(Math.exp(z))) - Math.log(s);
          }
          return -t;
        };
        var best = nelderMead(nll, [m0, Math.log(s0)], [s0 * 0.5, 0.3]);
        var mu = best[0], s = Math.exp(best[1]);
        return model({
          params: [{ name: 'Ubicación', value: mu }, { name: 'Escala', value: s }],
          loc: mu, scale: s, logL: -nll(best),
          cdf: function (v) { return 1 / (1 + Math.exp(-(v - mu) / s)); },
          quantile: function (p) { return mu + s * Math.log(p / (1 - p)); },
          pdf: function (v) { var e = Math.exp(-Math.abs(v - mu) / s); return e / (s * (1 + e) * (1 + e)); }
        });
      },
      sample: function (m, n, r) {
        var out = []; for (var i = 0; i < n; i++) { var u = uniform01(r); out.push(m.loc + m.scale * Math.log(u / (1 - u))); }
        return out;
      }
    }
  };
  var ORDER = ['normal', 'lognormal', 'weibull', 'gamma', 'exponential', 'logistic'];

  /* ------------------------------------------------------ Anderson-Darling */
  function adStat(sorted, cdf) {
    var n = sorted.length, F = sorted.map(function (v) { return clampP(cdf(v)); }), t = 0;
    for (var i = 0; i < n; i++) t += (2 * i + 1) * (Math.log(F[i]) + Math.log(1 - F[n - 1 - i]));
    return -n - t / n;
  }
  /* D'Agostino y Stephens (1986), normal con media y varianza estimadas. */
  function adNormalP(a2, n) {
    var aa = a2 * (1 + 0.75 / n + 2.25 / (n * n)), p;
    if (aa < 0.2) p = 1 - Math.exp(-13.436 + 101.14 * aa - 223.73 * aa * aa);
    else if (aa < 0.34) p = 1 - Math.exp(-8.318 + 42.796 * aa - 59.938 * aa * aa);
    else if (aa < 0.6) p = Math.exp(0.9177 - 4.279 * aa - 1.38 * aa * aa);
    else p = Math.exp(1.2937 - 5.709 * aa + 0.0186 * aa * aa);
    return Math.min(1, Math.max(0, p));
  }
  /* p por simulacion del modelo ajustado, reajustando cada muestra. */
  function adMonteCarlo(fam, fitted, a2, n, seed) {
    var r = rng(seed), ge = 0, valid = 0;
    for (var b = 0; b < MC_SAMPLES; b++) {
      var sim = fam.sample(fitted, n, r).sort(function (u, v) { return u - v; });
      var m = fam.fit(sim);
      if (!m) continue;
      valid++;
      if (adStat(sim, m.cdf) >= a2) ge++;
    }
    return valid ? (ge + 1) / (valid + 1) : NaN;
  }

  /* ------------------------------------------------------------ Box-Cox
   * y = x^lambda (ln x con lambda = 0), como Minitab. Lambda maximiza la
   * verosimilitud normal de los transformados mas el jacobiano, en [-5, 5]. */
  function boxCoxProfile(x, lam) {
    var n = x.length, l = x.map(Math.log), y = lam === 0 ? l : x.map(function (v) { return Math.pow(v, lam); });
    var m = mean(y), s2 = 0;
    for (var i = 0; i < n; i++) s2 += (y[i] - m) * (y[i] - m);
    s2 /= n;
    if (!(s2 > 0)) return -Infinity;
    var jac = n * Math.log(Math.abs(lam === 0 ? 1 : lam)) + (lam - 1) * sum(l);
    return -n / 2 * Math.log(2 * Math.PI * s2) - n / 2 + jac;
  }
  function boxCox(x) {
    var a = -5, b = 5, gr = (Math.sqrt(5) - 1) / 2;
    var c = b - gr * (b - a), d = a + gr * (b - a), fc = boxCoxProfile(x, c), fd = boxCoxProfile(x, d);
    for (var i = 0; i < 200 && b - a > 1e-8; i++) {
      if (fc > fd) { b = d; d = c; fd = fc; c = b - gr * (b - a); fc = boxCoxProfile(x, c); }
      else { a = c; c = d; fc = fd; d = a + gr * (b - a); fd = boxCoxProfile(x, d); }
    }
    var lam = (a + b) / 2;
    if (Math.abs(lam) < 1e-6) lam = 0;
    var tr = function (v) { return lam === 0 ? Math.log(v) : Math.pow(v, lam); };
    return { lambda: lam, transform: tr, logL: boxCoxProfile(x, lam) };
  }

  /* --------------------------------------------------- posiciones de graficas
   * Rango mediano de Benard, (i - 0.3) / (n + 0.4), el de Minitab. */
  function plotPositions(n) {
    var out = [];
    for (var i = 1; i <= n; i++) out.push((i - 0.3) / (n + 0.4));
    return out;
  }

  /* ------------------------------------------------------------- analyze */
  function analyze(values, options) {
    options = options || {};
    var x = values.map(Number).filter(function (v) { return isFinite(v); });
    var n = x.length, warnings = [], notes = [];
    if (n < 8) throw new Error('Se necesitan al menos 8 mediciones; hay ' + n + '.');
    var sorted = x.slice().sort(function (a, b) { return a - b; });
    var m = mean(x), s = sdUnbiased(x, m);
    if (!(s > 0)) throw new Error('Las ' + n + ' mediciones son el mismo valor: no hay distribución que ajustar.');
    var positive = sorted[0] > 0;
    var seed = seedOf(sorted);
    var pos = plotPositions(n);
    var mo = global.MSANormality ? global.MSANormality.moments(x) : null;

    var candidates = ORDER.map(function (id, ci) {
      var fam = FAMILIES[id];
      var base = { id: id, name: fam.name, k: fam.k };
      if (fam.positive && !positive) {
        base.reason = 'Solo para datos mayores que cero.';
        return base;
      }
      var mdl = fam.fit(sorted);
      if (!mdl) { base.reason = 'El ajuste no converge con estos datos.'; return base; }
      var a2 = adStat(sorted, mdl.cdf), p, pMethod;
      if (id === 'normal') { p = adNormalP(a2, n); pMethod = 'formula'; }
      else if (id === 'lognormal') { p = adNormalP(adStat(sorted.map(Math.log), FAMILIES.normal.fit(sorted.map(Math.log)).cdf), n); pMethod = 'formula'; }
      else { p = adMonteCarlo(fam, mdl, a2, n, (seed + ci * 7919) >>> 0); pMethod = 'simulacion'; }
      base.params = mdl.params;
      base.logL = mdl.logL;
      base.aic = 2 * fam.k - 2 * mdl.logL;
      base.ad = a2; base.p = p; base.pMethod = pMethod;
      base.fits = p >= ALPHA;
      base.cdf = mdl.cdf; base.quantile = mdl.quantile; base.pdf = mdl.pdf;
      base.plot = sorted.map(function (v, i) { return { x: mdl.quantile(pos[i]), y: v }; });
      return base;
    });

    /* Box-Cox: la normal sobre los datos transformados. */
    if (positive) {
      var bc = boxCox(sorted);
      var y = sorted.map(bc.transform).sort(function (a, b) { return a - b; });
      var nf = FAMILIES.normal.fit(y);
      var a2bc = nf ? adStat(y, nf.cdf) : NaN;
      var lam = bc.lambda;
      var bcInv = function (t) { return lam === 0 ? Math.exp(t) : (t > 0 || lam % 2 === 0 ? Math.pow(t, 1 / lam) : NaN); };
      var bcCdf = function (v) {
        if (v <= 0) return 0;
        var u = nf.cdf(bc.transform(v));
        return lam < 0 ? 1 - u : u;
      };
      var bcQ = function (p) { return bcInv(nf.quantile(lam < 0 ? 1 - p : p)); };
      candidates.push({
        id: 'boxcox', name: 'Box-Cox + normal', k: 3, transform: true,
        params: [{ name: 'Lambda', value: lam }].concat(nf ? nf.params.map(function (q) { return { name: q.name + ' (transformados)', value: q.value }; }) : []),
        lambda: lam, transformFn: bc.transform,
        logL: bc.logL, aic: 6 - 2 * bc.logL,
        ad: a2bc, p: nf ? adNormalP(a2bc, n) : NaN, pMethod: 'formula',
        fits: nf ? adNormalP(a2bc, n) >= ALPHA : false,
        cdf: bcCdf, quantile: bcQ,
        pdf: function (v) {
          if (v <= 0) return 0;
          var d = lam === 0 ? 1 / v : Math.abs(lam) * Math.pow(v, lam - 1);
          return nf.pdf(bc.transform(v)) * d;
        },
        plot: sorted.map(function (v, i) { return { x: bcQ(pos[i]), y: v }; })
      });
    } else {
      candidates.push({ id: 'boxcox', name: 'Box-Cox + normal', k: 3, transform: true, reason: 'Solo para datos mayores que cero.' });
    }

    /* Mejor ajuste: AIC mas bajo entre las que AD no rechaza. */
    var usable = candidates.filter(function (c) { return isFinite(c.aic) && c.fits; });
    usable.sort(function (a, b) { return a.aic - b.aic; });
    var best = usable.length ? usable[0].id : null;

    if (!positive) notes.push('Hay datos de cero o negativos: lognormal, Weibull, gamma, exponencial y Box-Cox solo se ajustan a valores mayores que cero.');
    if (n < 30) warnings.push(n + ' mediciones: con pocos datos la prueba de Anderson-Darling rechaza poco, y varias distribuciones pueden ajustar a la vez.');
    if (!best) warnings.push('Ninguna candidata se ajusta a los datos (todas con p < ' + ALPHA + ').');
    var res = global.MSANormality ? global.MSANormality.resolution(x) : null;
    if (res && res.distinct < Math.min(n, 10)) {
      warnings.push('Solo ' + res.distinct + ' valores distintos en ' + n + ' mediciones: la resolución gruesa puede hacer que Anderson-Darling rechace cualquier distribución continua.');
    }
    notes.push('Parámetros por máxima verosimilitud; en la normal y la lognormal, la desviación estándar es la insesgada, como Minitab.');
    notes.push('Valor p de Anderson-Darling: fórmula de D\'Agostino y Stephens en normal, lognormal y Box-Cox; en Weibull, gamma, exponencial y logística, por simulación con ' + MC_SAMPLES + ' muestras del modelo ajustado.');
    notes.push('Mejor ajuste: AIC más bajo entre las candidatas con p ≥ ' + ALPHA + '. El AIC compara candidatas entre sí; no prueba que el modelo describa bien las colas.');

    return {
      model: 'distribution', n: n, mean: m, sd: s, min: sorted[0], max: sorted[n - 1],
      skewness: mo ? mo.skewness : null, kurtosis: mo ? mo.kurtosis : null,
      positive: positive, sorted: sorted, candidates: candidates, best: best,
      alpha: ALPHA, mcSamples: MC_SAMPLES, warnings: warnings, notes: notes
    };
  }

  /* El motor de la app recibe renglones {operator, part, replicate, value}. */
  function compute(rows, options) {
    var errors = [];
    var vals = [];
    rows.forEach(function (r, i) {
      var v = String(r.value === undefined || r.value === null ? '' : r.value).trim();
      if (v === '') { errors.push('Fila ' + (i + 1) + ': falta la medición.'); return; }
      var num = Number(v);
      if (!isFinite(num)) { errors.push('Fila ' + (i + 1) + ': la medición "' + v + '" no es un número válido.'); return; }
      vals.push(num);
    });
    if (errors.length) { var e = new Error(errors[0]); e.details = errors; throw e; }
    var out = analyze(vals, options);
    out.values = vals;
    return out;
  }

  function pText(c) {
    if (!isFinite(c.p)) return '-';
    if (c.pMethod === 'simulacion' && c.p < 1 / (MC_SAMPLES + 1) * 1.5) return '< 0.001';
    if (c.p < 0.005) return '< 0.005';
    return c.p.toFixed(3);
  }

  global.MSADist = {
    analyze: analyze, compute: compute, families: FAMILIES, order: ORDER,
    adStat: adStat, adNormalP: adNormalP, boxCox: boxCox, gammaInv: gammaInv,
    digamma: digamma, pText: pText, MC_SAMPLES: MC_SAMPLES, ALPHA: ALPHA
  };
})(typeof window !== 'undefined' ? window : globalThis);
