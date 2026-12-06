/* ============================================================================
 * capacidad.js - Capacidad de proceso con distribucion normal (fase 2).
 *
 * Entrada: las mediciones EN ORDEN DE TIEMPO, agrupadas en subgrupos del
 * mismo tamano. Con subgrupos de 1 son mediciones individuales.
 *
 *   rows: [{ part: <nombre del subgrupo>, value }]   (en orden: subgrupo 1
 *         completo, luego el 2, ...). El campo operator se ignora.
 *
 * Que calcula:
 *   - Carta de control: X-barra y R (subgrupos de 2 a 25) o I-MR (de 1).
 *   - Estabilidad: prueba 1 (punto fuera de los limites) en las dos cartas y
 *     prueba 2 (9 puntos seguidos del mismo lado de la linea central) en la
 *     de posicion, como las pruebas 1 y 2 de Minitab.
 *   - sigma dentro: R-barra / d2 (o MR-barra / 1.128), como el manual AIAG de
 *     SPC. sigma total: desviacion estandar de todas las mediciones.
 *   - Cp, Cpk (sigma dentro) y Pp, Ppk (sigma total); con un solo limite,
 *     solo el lado que existe.
 *   - PPM fuera de especificacion: observados (contados) y esperados (de la
 *     normal), por separado.
 *   - Normalidad de las mediciones con Anderson-Darling (MSANormality).
 *
 * Lo que NO hace: decidir por la gente. Si el proceso no es estable, Cp y Cpk
 * se publican marcados como no predictivos y Pp/Ppk como desempeno observado,
 * sin clasificacion. Si los datos no son normales, los indices se publican
 * con esa advertencia y tampoco se clasifican.
 *
 * Modulo puro: sin DOM. Depende de MSAStats, MSAAnova (constantes de cartas)
 * y MSANormality, los tres solo al usarse.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var MIN_SUBGROUPS = 25;
  var RUN_LENGTH = 9;
  var LIMITS = { ok: 1.33, warn: 1.0 };

  function mean(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function sd(a) {
    var m = mean(a), s = 0;
    for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }
  /* Constante c4(n): E[s] = c4 sigma para muestras normales de tamano n.
     Con ella salen las de la carta X-barra y s (A3, B3, B4). */
  function c4(n) {
    var lg = global.MSAStats.logGamma;
    return Math.sqrt(2 / (n - 1)) * Math.exp(lg(n / 2) - lg((n - 1) / 2));
  }
  function sConstants(n) {
    var c = c4(n), w = 3 * Math.sqrt(1 - c * c) / c;
    return { c4: c, A3: 3 / (c * Math.sqrt(n)), B3: Math.max(0, 1 - w), B4: 1 + w };
  }

  function num(v) {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    var x = Number(String(v).trim().replace(',', '.'));
    return isFinite(x) ? x : NaN;
  }
  function fmt(x, d) { return Number(x).toFixed(d === undefined ? 2 : d); }

  /* ------------------------------------------------------------------------
   * validate(rows) - subgrupos completos y del mismo tamano, en orden.
   * ----------------------------------------------------------------------*/
  function validate(rows) {
    var errors = [], warnings = [];
    if (!rows || !rows.length) return { ok: false, errors: ['No hay datos que analizar.'], warnings: [], meta: null };
    var order = [], groups = Object.create(null);
    rows.forEach(function (row, i) {
      var g = String(row.part === undefined || row.part === null ? '' : row.part).trim();
      if (!g) { errors.push('Fila ' + (i + 1) + ': falta el subgrupo.'); return; }
      var v = num(row.value);
      if (v === null) { errors.push('Fila ' + (i + 1) + ': falta la medición.'); return; }
      if (isNaN(v)) { errors.push('Fila ' + (i + 1) + ': la medición "' + row.value + '" no es un número válido.'); return; }
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(v);
    });
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, meta: null };
    var sizes = order.map(function (g) { return groups[g].length; });
    var n = sizes[0];
    if (sizes.some(function (s) { return s !== n; })) {
      errors.push('Los subgrupos no tienen el mismo tamaño (entre ' + Math.min.apply(null, sizes) + ' y ' +
        Math.max.apply(null, sizes) + ' mediciones).');
    }
    if (n > 25) errors.push('Subgrupos de ' + n + ' mediciones: la carta X-barra y R de esta página llega a 25.');
    var N = order.length * n;
    if (n === 1 && N < 2) errors.push('Se necesitan al menos 2 mediciones.');
    if (n > 1 && order.length < 2) errors.push('Se necesitan al menos 2 subgrupos.');
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, meta: null };
    if (order.length < MIN_SUBGROUPS) {
      warnings.push(order.length + (n === 1 ? ' mediciones' : ' subgrupos') + ': los índices tienen ' +
        'intervalos amplios (referencia usual: al menos ' + MIN_SUBGROUPS + ').');
    }
    return { ok: true, errors: [], warnings: warnings,
             meta: { subgroups: order, values: order.map(function (g) { return groups[g]; }), size: n, n: N } };
  }

  /* ------------------------------------------------------------------------
   * Pruebas de estabilidad sobre una serie con su linea central y limites.
   * ----------------------------------------------------------------------*/
  function signals(values, center, lcl, ucl, withRuns) {
    var out = [];
    values.forEach(function (v, i) {
      if ((ucl !== null && v > ucl + 1e-12) || (lcl !== null && v < lcl - 1e-12)) out.push({ index: i, test: 1 });
    });
    if (withRuns) {
      var run = 0, side = 0;
      values.forEach(function (v, i) {
        var s = v > center + 1e-12 ? 1 : v < center - 1e-12 ? -1 : 0;
        if (s !== 0 && s === side) run++;
        else { run = s === 0 ? 0 : 1; side = s; }
        if (run >= RUN_LENGTH) out.push({ index: i, test: 2 });
      });
    }
    return out;
  }

  /* ------------------------------------------------------------------------
   * Indices de un lado o de los dos, con un sigma dado.
   * ----------------------------------------------------------------------*/
  /* Indices con un sigma dado. Un limite marcado como LIMITE FISICO (la
     medicion no puede pasar de ahi, como el 0 de una planitud) no es una
     especificacion: su lado no tiene indice y no entra en Cp ni en el
     minimo de Cpk, como hace JASP con «Boundary». */
  function indices(mu, sigma, lsl, usl, bound) {
    if (!(sigma > 0)) return null;
    bound = bound || {};
    var lower = lsl === null || bound.lower ? null : (mu - lsl) / (3 * sigma);
    var upper = usl === null || bound.upper ? null : (usl - mu) / (3 * sigma);
    var both = lsl !== null && usl !== null && !bound.lower && !bound.upper;
    var k = lower === null ? upper : upper === null ? lower : Math.min(lower, upper);
    return { p: both ? (usl - lsl) / (6 * sigma) : null, lower: lower, upper: upper, k: k };
  }

  /* Intervalos de confianza, con las formulas de JASP (y Minitab):
       Cp, Pp:   indice * sqrt(chi2(alfa/2, gl) / gl)  a  indice * sqrt(chi2(1-alfa/2, gl) / gl)
       Cpk, Ppk: indice ± z * sqrt(1 / (9 N) + indice^2 / (2 gl))     (Bissell, 1990)
     gl = N - 1 para el largo plazo; para el corto plazo depende de como se
     estimo sigma dentro (withinDf). */
  function chiInterval(idx, df, conf) {
    if (idx === null || !isFinite(idx) || !(df > 0)) return null;
    var a = 1 - conf;
    return { lo: idx * Math.sqrt(global.MSAStats.chi2Inv(a / 2, df) / df),
             hi: idx * Math.sqrt(global.MSAStats.chi2Inv(1 - a / 2, df) / df), conf: conf };
  }
  function bissell(k, n, df, conf) {
    if (k === null || !isFinite(k) || !(df > 0) || n < 2) return null;
    var z = global.MSAStats.normalInv(1 - (1 - conf) / 2);
    var se = Math.sqrt(1 / (9 * n) + k * k / (2 * df));
    return { lo: k - z * se, hi: k + z * se, conf: conf };
  }

  /* Grados de libertad de sigma dentro, como JASP: 0.9 k (n - 1) con
     R-barra; f(n) k (n - 1) con s-barra (Bissell); N - 1 rangos moviles con
     individuales. */
  var SBAR_DF = { sizes: [2, 3, 4, 5, 6, 8, 10, 18, 65], factors: [0.88, 0.92, 0.94, 0.95, 0.96, 0.97, 0.98, 0.99, 1] };
  function withinDf(kind, k, n, N) {
    if (kind === 'I-MR') return N - 1;
    var base = k * (n - 1);
    if (kind === 'Xbar-R') return 0.9 * base;
    var f = SBAR_DF.factors[0];
    for (var i = 0; i < SBAR_DF.sizes.length; i++) if (n >= SBAR_DF.sizes[i]) f = SBAR_DF.factors[i];
    return f * base;
  }

  /* Cpm (indice de Taguchi): usa la distancia al valor objetivo en lugar de
     la desviacion contra la media. Formulas e intervalo de JASP. */
  function cpmOf(values, target, lsl, usl, bound, conf) {
    if (target === null) return null;
    bound = bound || {};
    var n = values.length, ss = 0, mu = mean(values), s = sd(values);
    values.forEach(function (x) { ss += (x - target) * (x - target); });
    var tau = Math.sqrt(ss / n);
    if (!(tau > 0)) return null;
    var hasL = lsl !== null && !bound.lower, hasU = usl !== null && !bound.upper, v;
    if (hasL && hasU) {
      v = Math.abs(target - (lsl + usl) / 2) < 1e-12 ? (usl - lsl) / (6 * tau)
        : Math.min(target - lsl, usl - target) / (3 * tau);
    } else if (hasU) v = (usl - target) / (3 * tau);
    else if (hasL) v = (target - lsl) / (3 * tau);
    else return null;
    var a = (mu - target) / s;
    var df = n * Math.pow(1 + a * a, 2) / (1 + 2 * a * a);
    return { value: v, interval: chiInterval(v, df, conf) };
  }

  function ppm(mu, sigma, lsl, usl, bound) {
    if (!(sigma > 0)) return null;
    bound = bound || {};
    var below = lsl === null || bound.lower ? null : 1e6 * global.MSAStats.normalCDF((lsl - mu) / sigma);
    var above = usl === null || bound.upper ? null : 1e6 * (1 - global.MSAStats.normalCDF((usl - mu) / sigma));
    return { below: below, above: above, total: (below || 0) + (above || 0) };
  }

  function classify(k) {
    if (k === null || !isFinite(k)) return null;
    if (k >= LIMITS.ok) return { level: 'ok', label: 'Aceptable (' + fmt(LIMITS.ok) + ' o más)' };
    if (k >= LIMITS.warn) return { level: 'warn', label: 'Condicional (' + fmt(LIMITS.warn) + ' a menos de ' + fmt(LIMITS.ok) + ')' };
    return { level: 'bad', label: 'No aceptable (menos de ' + fmt(LIMITS.warn) + ')' };
  }

  /* ------------------------------------------------------------------------
   * compute(rows, options)
   *   options: lsl, usl (al menos uno para los indices), target (opcional),
   *            conf (0.95 por omision, para el intervalo de Cpk y Ppk),
   *            within: 'rbar' (R-barra / d2 y carta X-barra y R, como el
   *                    manual AIAG de SPC; por omision) o 'sbar' (s-barra / c4
   *                    y carta X-barra y s, como JASP). Con individuales no
   *                    aplica: siempre MR-barra / 1.128.
   * ----------------------------------------------------------------------*/
  function compute(rows, options) {
    options = options || {};
    var val = validate(rows);
    if (!val.ok) { var err = new Error(val.errors[0]); err.details = val.errors; throw err; }
    var lsl = num(options.lsl), usl = num(options.usl), target = num(options.target);
    lsl = lsl === null || isNaN(lsl) ? null : lsl;
    usl = usl === null || isNaN(usl) ? null : usl;
    target = target === null || isNaN(target) ? null : target;
    var conf = options.conf || 0.90;
    var errors = [];
    if (lsl !== null && usl !== null && usl <= lsl) errors.push('USL tiene que ser mayor que LSL.');
    if (errors.length) { var e2 = new Error(errors[0]); e2.details = errors; throw e2; }

    var groups = val.meta.values, size = val.meta.size, names = val.meta.subgroups;
    var all = [];
    groups.forEach(function (g) { all = all.concat(g); });
    var N = all.length, mu = mean(all), sigmaOverall = sd(all);
    var warnings = val.warnings.slice(), notes = [];
    var CTRL = global.MSAAnova.CONTROL_CONSTANTS;

    var location, dispersion, sigmaWithin, chartKind;
    if (size === 1) {
      chartKind = 'I-MR';
      var mr = [];
      for (var i = 1; i < all.length; i++) mr.push(Math.abs(all[i] - all[i - 1]));
      var mrBar = mean(mr);
      sigmaWithin = mrBar / CTRL[2].d2;
      location = { label: 'Individuales', values: all.slice(), center: mu,
                   ucl: mu + 3 * sigmaWithin, lcl: mu - 3 * sigmaWithin, labels: names.slice() };
      dispersion = { label: 'Rango móvil', values: [null].concat(mr), center: mrBar,
                     ucl: CTRL[2].D4 * mrBar, lcl: 0, labels: names.slice() };
    } else if (options.within === 'sbar') {
      chartKind = 'Xbar-S';
      var sc = sConstants(size);
      var meansS = groups.map(mean);
      var sds = groups.map(sd);
      var sBar = mean(sds), xbbS = mean(meansS);
      sigmaWithin = sBar / sc.c4;
      location = { label: 'Promedio del subgrupo', values: meansS, center: xbbS,
                   ucl: xbbS + sc.A3 * sBar, lcl: xbbS - sc.A3 * sBar, labels: names.slice() };
      dispersion = { label: 'Desviación del subgrupo', values: sds, center: sBar,
                     ucl: sc.B4 * sBar, lcl: sc.B3 * sBar, labels: names.slice() };
    } else {
      chartKind = 'Xbar-R';
      var c = CTRL[size];
      var means = groups.map(mean);
      var ranges = groups.map(function (g) { return Math.max.apply(null, g) - Math.min.apply(null, g); });
      var rBar = mean(ranges), xbb = mean(means);
      sigmaWithin = rBar / c.d2;
      location = { label: 'Promedio del subgrupo', values: means, center: xbb,
                   ucl: xbb + c.A2 * rBar, lcl: xbb - c.A2 * rBar, labels: names.slice() };
      dispersion = { label: 'Rango del subgrupo', values: ranges, center: rBar,
                     ucl: c.D4 * rBar, lcl: c.D3 * rBar, labels: names.slice() };
    }

    var locSignals = signals(location.values, location.center, location.lcl, location.ucl, true);
    var disValues = dispersion.values.map(function (v) { return v === null ? dispersion.center : v; });
    var disSignals = signals(disValues, dispersion.center, dispersion.lcl > 0 ? dispersion.lcl : null, dispersion.ucl, false)
      .filter(function (s) { return dispersion.values[s.index] !== null; });
    location.signals = locSignals; dispersion.signals = disSignals;
    var stable = locSignals.length === 0 && disSignals.length === 0;

    var normality = global.MSANormality.andersonDarling(all);
    var normal = isNaN(normality.p) ? null : normality.p >= 0.05;
    var mom = global.MSANormality.moments(all);
    var res = global.MSANormality.resolution(all);

    var bound = { lower: !!options.lslBoundary && lsl !== null, upper: !!options.uslBoundary && usl !== null };
    var hasSpec = (lsl !== null && !bound.lower) || (usl !== null && !bound.upper);
    var within = hasSpec ? indices(mu, sigmaWithin, lsl, usl, bound) : null;
    var overall = hasSpec ? indices(mu, sigmaOverall, lsl, usl, bound) : null;
    var obs = null;
    if (hasSpec) {
      var useL = lsl !== null && !bound.lower, useU = usl !== null && !bound.upper;
      var nb = all.filter(function (x) { return useL && x < lsl; }).length;
      var na = all.filter(function (x) { return useU && x > usl; }).length;
      obs = { below: useL ? 1e6 * nb / N : null, above: useU ? 1e6 * na / N : null,
              total: 1e6 * (nb + na) / N, countBelow: nb, countAbove: na };
    }
    var dfWithin = withinDf(chartKind, names.length, size, N);
    var intervals = hasSpec ? {
      cp: chiInterval(within.p, dfWithin, conf), cpk: bissell(within.k, N, dfWithin, conf),
      pp: chiInterval(overall.p, N - 1, conf), ppk: bissell(overall.k, N, N - 1, conf)
    } : null;
    var cpm = hasSpec ? cpmOf(all, target, lsl, usl, bound, conf) : null;
    /* Bandas de la grafica de probabilidad, como JASP: percentil estimado
       ± z(0.975) · sqrt(Var(media) + z^2 Var(sigma)), con las varianzas de
       maxima verosimilitud de la normal (sigma^2/N y sigma^2/(2N)). */
    var qq = global.MSANormality.qqPoints(all).map(function (q) {
      var est = mu + q.theoretical * sigmaOverall;
      var half = 1.959963984540054 * sigmaOverall * Math.sqrt(1 / N + q.theoretical * q.theoretical / (2 * N));
      return { theoretical: q.theoretical, value: q.value, fit: est, lo: est - half, hi: est + half };
    });
    var classifiable = hasSpec && stable && normal !== false;

    /* --- Fase 3: datos no normales --------------------------------------
       Si Anderson-Darling rechaza la normal y hay especificacion, se busca
       la distribucion que mejor ajusta (MSADist) y se calcula Ppk por
       percentiles, como Minitab en su capacidad no normal:
         Ppk = min[(USL - X50) / (X99.865 - X50), (X50 - LSL) / (X50 - X0.135)]
       Es largo plazo (variacion total), y por eso se llama Ppk. Si ninguna
       candidata se ajusta, no hay modelo defendible y no se publica. */
    var nonNormal = null;
    if (hasSpec && normal === false && global.MSADist && N >= 8) {
      try {
        var fit = global.MSADist.analyze(all), cand = null;
        fit.candidates.forEach(function (c) { if (c.id === fit.best) cand = c; });
        nonNormal = { fit: fit, model: cand ? cand.id : null, name: cand ? cand.name : null };
        if (cand) {
          var uL = lsl !== null && !bound.lower, uU = usl !== null && !bound.upper;
          var x0 = cand.quantile(0.00135), x5 = cand.quantile(0.5), x1 = cand.quantile(0.99865);
          var ppl = uL ? (x5 - lsl) / (x5 - x0) : null, ppu = uU ? (usl - x5) / (x1 - x5) : null;
          var ks = [ppl, ppu].filter(function (v) { return v !== null && isFinite(v); });
          var pb = uL ? 1e6 * cand.cdf(lsl) : null, pa = uU ? 1e6 * (1 - cand.cdf(usl)) : null;
          nonNormal.percentiles = { p00135: x0, p50: x5, p99865: x1 };
          nonNormal.pp = uL && uU ? (usl - lsl) / (x1 - x0) : null;
          nonNormal.ppl = ppl; nonNormal.ppu = ppu;
          nonNormal.ppk = ks.length ? Math.min.apply(null, ks) : null;
          nonNormal.ppm = { below: pb, above: pa, total: (pb || 0) + (pa || 0) };
          nonNormal.assessment = stable && nonNormal.ppk !== null ? classify(nonNormal.ppk) : null;
        }
      } catch (e) { nonNormal = null; }
    }

    /* --- Avisos: lo que cambia como se leen los numeros ------------------ */
    if (!hasSpec && (lsl !== null || usl !== null)) {
      warnings.push('Los límites capturados son límites físicos: sin especificación no se calculan índices. ' +
        'Se muestran la carta de control y la distribución de los datos.');
    } else if (!hasSpec) {
      warnings.push('Sin LSL ni USL no se calculan índices de capacidad: se muestran la carta de control y la ' +
        'distribución de los datos.');
    }
    if (!stable) {
      var parts = [];
      if (locSignals.some(function (s) { return s.test === 1; }))
        parts.push(plural(countTest(locSignals, 1), 'punto', 'puntos') + ' fuera de los límites en la carta de ' + location.label.toLowerCase());
      if (locSignals.some(function (s) { return s.test === 2; }))
        parts.push('una racha de ' + RUN_LENGTH + ' o más puntos del mismo lado de la línea central');
      if (disSignals.length)
        parts.push(plural(disSignals.length, 'punto', 'puntos') + ' fuera de los límites en la carta de ' + dispersion.label.toLowerCase());
      warnings.push('El proceso muestra señales de inestabilidad: ' + parts.join('; ') + '. Cp y Cpk suponen un ' +
        'proceso estable y se muestran sin clasificar; Pp y Ppk describen solo los datos capturados.');
    }
    if (normal === false) {
      warnings.push('Las mediciones no siguen una distribución normal (Anderson-Darling: ' + pfmt(normality.p) +
        '). Los índices de la normal se muestran sin clasificar; las PPM esperadas con la normal pueden diferir en las colas.');
      if (nonNormal && !nonNormal.model) {
        warnings.push('Ninguna distribución candidata se ajusta a los datos (todas con p < 0.05 en Anderson-Darling): ' +
          'no hay un modelo defendible y no se calcula Ppk por percentiles.');
      }
    }
    if (res.distinct < Math.min(10, N / 3)) {
      notes.push('Solo ' + res.distinct + ' valores distintos en ' + N + ' mediciones: la resolución del registro ' +
        'es gruesa, y eso por sí solo puede hacer que Anderson-Darling rechace la normalidad.');
    }
    /* Redacción del método como la del rediseño aprobado: corta y en la
       misma forma «Concepto: definición». */
    var locName = size === 1 ? 'la carta I' : 'la carta X-barra';
    notes.push((size === 1
      ? 'σ dentro: rango móvil promedio / 1.128.'
      : chartKind === 'Xbar-S'
        ? 'σ dentro: desviación estándar promedio de los subgrupos / c4 (c4 = ' + sConstants(size).c4.toFixed(4) +
          ' con subgrupos de ' + size + ').'
        : 'σ dentro: rango promedio / d2 (d2 = ' + CTRL[size].d2 + ' con subgrupos de ' + size + ').') +
      ' σ total: desviación estándar de las ' + N + ' mediciones. Corto plazo (Cp, Cpk) usa σ dentro; ' +
      'largo plazo (Pp, Ppk), σ total.');
    notes.push('Estabilidad: prueba 1, un punto fuera de los límites, en las dos cartas; prueba 2, ' + RUN_LENGTH +
      ' puntos seguidos del mismo lado de la línea central, en ' + locName + '.');
    if (hasSpec) {
      var dfw = Math.round(dfWithin * 100) / 100;
      notes.push('Intervalos al ' + Math.round(conf * 100) + ' %: Cp y Pp, chi-cuadrada; Cpk y Ppk, aproximación de ' +
        'Bissell. Grados de libertad: ' + (N - 1 === dfw ? (N - 1) + ' en los dos plazos'
          : (N - 1) + ' a largo plazo y ' + dfw + ' a corto plazo (' +
            (chartKind === 'Xbar-R' ? '0.9 · k(n − 1)' : 'f(n) · k(n − 1)') + ')') + ', como JASP.');
    }
    if (nonNormal && nonNormal.model) {
      notes.push('Ppk por percentiles: con el modelo ' + nonNormal.name + ', mejor ajuste entre las candidatas que ' +
        'Anderson-Darling no rechaza (AIC más bajo). Ppk = min[(USL − X50) / (X99.865 − X50), (X50 − LSL) / ' +
        '(X50 − X0.135)], con los percentiles del modelo; PPM esperadas, de sus colas.');
    }
    if (target !== null && hasSpec && lsl !== null && usl !== null) {
      notes.push('Cpm: dispersión alrededor del valor objetivo (' + target + '), no de la media.');
    }
    if (bound.lower || bound.upper) {
      notes.push((bound.lower ? 'LSL' : 'USL') + (bound.lower && bound.upper ? ' y USL son límites físicos' : ' es un límite físico') +
        ': la medición no puede pasar de ahí, así que ese lado no tiene índice ni PPM, y Cp y Pp no se calculan.');
    }

    return {
      model: 'capability',
      meta: { subgroups: names.length, size: size, n: N, chart: chartKind },
      spec: { lsl: lsl, usl: usl, target: target,
              oneSided: hasSpec && (lsl === null || usl === null || bound.lower || bound.upper) },
      mean: mu, sigmaWithin: sigmaWithin, sigmaOverall: sigmaOverall,
      stable: stable, normal: normal, normality: normality, moments: mom, resolution: res,
      within: within, overall: overall,
      limits: LIMITS, intervals: intervals, dfWithin: dfWithin, conf: conf, cpm: cpm, bound: bound,
      cpkInterval: intervals ? intervals.cpk : null,
      ppkInterval: intervals ? intervals.ppk : null,
      ppmObserved: obs,
      ppmWithin: hasSpec ? ppm(mu, sigmaWithin, lsl, usl, bound) : null,
      ppmOverall: hasSpec ? ppm(mu, sigmaOverall, lsl, usl, bound) : null,
      probability: qq,
      nonNormal: nonNormal,
      assessment: {
        cpk: classifiable && within ? classify(within.k) : null,
        ppk: classifiable && overall ? classify(overall.k) : null
      },
      charts: { kind: chartKind, location: location, dispersion: dispersion, values: all },
      warnings: warnings, notes: notes
    };
  }

  function countTest(list, t) { return list.filter(function (s) { return s.test === t; }).length; }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function pfmt(p) { return p < 0.001 ? 'p < 0.001' : 'p = ' + p.toFixed(3); }

  global.MSACapability = { compute: compute, validate: validate, indices: indices, LIMITS: LIMITS,
                           c4: c4, sConstants: sConstants,
                           MIN_SUBGROUPS: MIN_SUBGROUPS, RUN_LENGTH: RUN_LENGTH };
})(typeof window !== 'undefined' ? window : globalThis);
