/* ============================================================================
 * tests-capacidad.js - Fase 2: capacidad de proceso con distribucion normal.
 *
 * Contra que se valida: una implementacion independiente en Python (NumPy y
 * SciPy 1.18, 6-dic-2026) sobre los mismos datos, con las mismas formulas
 * del manual AIAG de SPC:
 *   sigma dentro = R-barra / d2  (o MR-barra / 1.128 con individuales)
 *   sigma total  = desviacion estandar de todas las mediciones (n - 1)
 *   PPM esperadas = colas de la normal con cada sigma.
 * Mas propiedades: cambiar de unidades no mueve los indices; reordenar los
 * subgrupos cambia la carta (el orden importa) pero no Cp ni Pp.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var T = global.MSATestKit;
  var test = T.test, near = T.near, assert = T.assert;
  var C = global.MSACapability;

  /* 25 subgrupos de 5, normal(10.004, 0.015), semilla 20261206 de NumPy.
     El subgrupo 16 cae fuera del limite superior de la carta X-barra. */
  var SUB = [[9.98, 10.007, 10.011, 10.001, 10.007], [10.023, 10.01, 9.981, 10.0, 9.98],
    [9.972, 9.984, 10.008, 10.011, 10.04], [10.042, 10.016, 10.027, 9.995, 9.988],
    [10.005, 10.005, 10.019, 10.028, 10.004], [10.011, 10.007, 10.029, 9.974, 10.019],
    [10.01, 9.979, 10.004, 10.007, 9.982], [10.011, 10.008, 9.995, 10.022, 10.015],
    [10.01, 9.981, 10.003, 10.011, 10.013], [10.011, 10.001, 9.982, 10.0, 10.007],
    [9.99, 10.01, 9.999, 9.996, 10.003], [10.031, 10.001, 10.025, 10.011, 10.0],
    [9.997, 10.017, 10.006, 10.023, 10.008], [10.011, 9.996, 10.029, 10.011, 9.978],
    [10.02, 10.016, 10.025, 9.999, 10.014], [10.036, 10.041, 10.026, 10.01, 10.018],
    [9.97, 9.994, 9.993, 9.989, 10.013], [9.996, 9.991, 10.012, 10.009, 10.007],
    [10.027, 9.967, 9.998, 9.978, 9.988], [10.005, 10.008, 10.017, 10.021, 9.983],
    [10.005, 10.008, 9.985, 10.007, 10.02], [10.032, 9.996, 10.009, 9.993, 9.995],
    [9.989, 10.031, 9.998, 10.016, 10.007], [9.996, 10.015, 10.01, 10.007, 9.999],
    [9.996, 9.997, 9.991, 9.997, 9.982]];

  /* 30 individuales, normal(25, 0.4), misma semilla, continuacion. */
  var IND = [24.6, 25.59, 24.95, 24.72, 25.25, 24.68, 25.19, 24.99, 25.8, 24.81, 24.52, 24.89, 25.13,
    24.86, 25.46, 25.04, 24.88, 24.77, 25.66, 25.35, 25.33, 25.12, 25.02, 25.29, 24.67, 24.75, 25.16,
    25.28, 25.19, 25.93];

  function rowsOf(groups) {
    var rows = [];
    groups.forEach(function (g, i) {
      g.forEach(function (v) { rows.push({ part: 'Subgrupo ' + (i + 1), value: v }); });
    });
    return rows;
  }

  test('capacidad X-barra/R: índices y PPM coinciden con NumPy/SciPy', function () {
    var r = C.compute(rowsOf(SUB), { lsl: 9.94, usl: 10.06 });
    near(r.mean, 10.00504, 1e-9, 'media');
    near(r.sigmaWithin, 0.015322441960447119, 1e-12, 'σ dentro');
    near(r.sigmaOverall, 0.015637733521115475, 1e-12, 'σ total');
    near(r.within.p, 1.3052749719416494, 1e-9, 'Cp');
    near(r.within.k, 1.195631874298529, 1e-9, 'Cpk');
    near(r.overall.p, 1.2789577193519999, 1e-9, 'Pp');
    near(r.overall.k, 1.1715252709264103, 1e-9, 'Ppk');
    near(r.ppmWithin.total, 178.26075524252082, 1e-3, 'PPM esperadas (dentro)');
    near(r.ppmOverall.total, 236.198734964832, 1e-3, 'PPM esperadas (total)');
    near(r.normality.a2, 0.48063359199611, 1e-7, 'A2 de Anderson-Darling');
    assert(r.ppmObserved.total === 0, 'ninguna medición fuera de especificación');
  });

  test('capacidad X-barra/R: límites de la carta y la señal del subgrupo 16', function () {
    var r = C.compute(rowsOf(SUB), { lsl: 9.94, usl: 10.06 });
    near(r.charts.location.ucl, 10.025604280000001, 1e-9, 'LSC de X-barra');
    near(r.charts.location.lcl, 9.98447572, 1e-9, 'LIC de X-barra');
    near(r.charts.dispersion.ucl, 0.07534295999999999, 1e-9, 'LSC de R');
    assert(r.charts.location.signals.length === 1 && r.charts.location.signals[0].index === 15,
      'una señal, en el subgrupo 16: ' + JSON.stringify(r.charts.location.signals));
    assert(r.stable === false, 'inestable');
    assert(r.assessment.cpk === null && r.assessment.ppk === null, 'inestable: sin clasificación');
    assert(r.warnings.some(function (w) { return w.indexOf('fuera de los límites') >= 0; }), r.warnings.join(' | '));
  });

  test('capacidad I-MR: individuales coinciden con NumPy/SciPy y se clasifican', function () {
    var rows = IND.map(function (v, i) { return { part: String(i + 1), value: v }; });
    var r = C.compute(rows, { lsl: 23.5, usl: 26.5 });
    assert(r.meta.chart === 'I-MR', 'carta I-MR');
    near(r.sigmaWithin, 0.3604181951577405, 1e-12, 'σ dentro = MR / 1.128');
    near(r.within.k, 1.2984916030534377, 1e-9, 'Cpk');
    near(r.overall.k, 1.3117233188394752, 1e-9, 'Ppk');
    near(r.ppmWithin.total, 53.754648047688036, 1e-4, 'PPM dentro');
    assert(r.stable, 'estable: ' + JSON.stringify(r.charts.location.signals));
    assert(r.normal === true, 'normal');
    assert(r.assessment.cpk.level === 'warn', 'Cpk 1.30: condicional');
    assert(r.assessment.ppk.level === 'warn', 'Ppk 1.31: condicional');
  });

  test('capacidad: un solo límite da solo el lado que existe', function () {
    var rows = IND.map(function (v, i) { return { part: String(i + 1), value: v }; });
    var r = C.compute(rows, { usl: 26.5 });
    assert(r.within.p === null && r.within.lower === null, 'sin Cp ni Cpl');
    near(r.within.k, r.within.upper, 1e-15, 'Cpk = Cpu');
    assert(r.spec.oneSided, 'marcado como unilateral');
  });

  test('capacidad: sin especificación se muestra la carta y se dice por qué no hay índices', function () {
    var r = C.compute(rowsOf(SUB), {});
    assert(r.within === null && r.overall === null && r.ppmObserved === null, 'sin índices');
    assert(r.warnings.some(function (w) { return w.indexOf('Sin LSL ni USL') === 0; }), r.warnings.join(' | '));
    assert(r.charts.location.values.length === 25, 'la carta sí sale');
  });

  test('capacidad: cambiar de unidades no mueve los índices', function () {
    var a = C.compute(rowsOf(SUB), { lsl: 9.94, usl: 10.06 });
    var conv = SUB.map(function (g) { return g.map(function (v) { return v / 25.4; }); });
    var b = C.compute(rowsOf(conv), { lsl: 9.94 / 25.4, usl: 10.06 / 25.4 });
    near(b.within.k, a.within.k, 1e-9, 'Cpk');
    near(b.overall.k, a.overall.k, 1e-9, 'Ppk');
  });

  test('capacidad: el orden importa en la carta, no en Cp ni en Pp', function () {
    var shuffled = SUB.slice().reverse();
    var a = C.compute(rowsOf(SUB), { lsl: 9.94, usl: 10.06 });
    var b = C.compute(rowsOf(shuffled), { lsl: 9.94, usl: 10.06 });
    near(b.within.p, a.within.p, 1e-12, 'Cp (R-barra no depende del orden de los subgrupos)');
    near(b.overall.p, a.overall.p, 1e-12, 'Pp');
    assert(b.charts.location.signals[0].index === 25 - 1 - 15, 'la señal se mueve con su subgrupo');
    var rowsA = IND.map(function (v, i) { return { part: String(i + 1), value: v }; });
    var rowsB = IND.slice().reverse().concat([]).map(function (v, i) { return { part: String(i + 1), value: v }; });
    rowsB.push(rowsB.shift());
    var x = C.compute(rowsA, { lsl: 23.5, usl: 26.5 }), y = C.compute(rowsB, { lsl: 23.5, usl: 26.5 });
    assert(Math.abs(x.sigmaWithin - y.sigmaWithin) > 1e-6, 'con individuales, el rango móvil sí depende del orden');
  });

  test('capacidad: subgrupos de distinto tamaño y valores no numéricos se rechazan', function () {
    var rows = rowsOf(SUB); rows.pop();
    var threw = false;
    try { C.compute(rows, {}); } catch (e) { threw = /mismo tamaño/.test(e.message); }
    assert(threw, 'subgrupo incompleto');
    var bad = rowsOf(SUB); bad[3].value = 'x';
    threw = false;
    try { C.compute(bad, {}); } catch (e2) { threw = /no es un número válido/.test(e2.message); }
    assert(threw, 'valor no numérico');
  });

  test('capacidad: menos de 25 subgrupos avisa', function () {
    var r = C.compute(rowsOf(SUB.slice(0, 10)), { lsl: 9.94, usl: 10.06 });
    assert(r.warnings.some(function (w) { return w.indexOf('10 subgrupos') === 0; }), r.warnings.join(' | '));
  });

  test('capacidad: el encabezado del reporte dice subgrupos, carta e índices', function () {
    var r = C.compute(rowsOf(SUB), { lsl: 9.94, usl: 10.06 });
    var rows = global.MSAReport.headerRows(r, { date: 'hoy', method: 'capacidad', operators: 1, parts: 25,
                                                 replicates: 5, spec: 'LSL = 9.94 , USL = 10.06' });
    var txt = rows.map(function (x) { return x[0] + ': ' + x[1]; }).join(' | ');
    assert(txt.indexOf('25 subgrupos × 5 mediciones por subgrupo = 125 mediciones') >= 0, txt);
    assert(txt.indexOf('Cpk: 1.20 (sin clasificar)') >= 0, txt);
    assert(/\d+ señal/.test(txt), txt);
    var pend = global.MSAReport.headerRows(null, { date: 'hoy', method: 'capacidad', operators: 1, parts: 30, replicates: 1 });
    assert(pend.some(function (x) { return x[1] === '30 mediciones individuales'; }), JSON.stringify(pend));
  });

  /* El ejemplo de JASP 0.19 que corrió David Flores el 6-dic-2026: 15 datos
     en una columna, subgrupos de 5, LSL 0 y USL 10, carta X-barra y s. Las
     cifras de la derecha son las que publica JASP, con sus decimales. */
  var JASP = [5, 7, 8, 5, 4, 5, 4, 6, 6, 7, 6, 8, 5, 8, 7];
  function jaspRows() { return JASP.map(function (v, i) { return { part: 'S' + (Math.floor(i / 5) + 1), value: v }; }); }

  test('capacidad X-barra/s: coincide con lo que publica JASP', function () {
    var r = C.compute(jaspRows(), { lsl: 0, usl: 10, within: 'sbar' });
    assert(r.meta.chart === 'Xbar-S', 'carta X-barra y s');
    near(r.sigmaWithin, 1.449, 5e-4, 'σ dentro');
    near(r.sigmaOverall, 1.387, 5e-4, 'σ total');
    near(r.within.p, 1.15, 5e-3, 'Cp');
    near(r.within.lower, 1.395, 5e-4, 'CPL');
    near(r.within.k, 0.905, 5e-4, 'Cpk');
    near(r.overall.p, 1.202, 5e-4, 'Pp');
    near(r.overall.k, 0.945, 5e-4, 'Ppk');
    near(r.ppmWithin.below, 14.214, 5e-3, 'PPM < LSL esperadas, corto plazo');
    near(r.ppmWithin.above, 3325.739, 5e-3, 'PPM > USL esperadas, corto plazo');
    near(r.ppmOverall.total, 2291.463, 5e-3, 'PPM esperadas, largo plazo');
    near(r.charts.location.ucl, 8.011, 5e-4, 'LSC de X-barra');
    near(r.charts.location.lcl, 4.122, 5e-4, 'LIC de X-barra');
    near(r.charts.dispersion.center, 1.362, 5e-4, 's-barra');
    near(r.charts.dispersion.ucl, 2.846, 5e-4, 'LSC de s');
    assert(r.charts.dispersion.lcl === 0, 'LIC de s = 0 con subgrupos de 5');
    near(r.normality.a2, 0.495, 5e-4, 'AD');
    near(r.normality.p, 0.182, 5e-4, 'p de AD');
  });

  /* Intervalos al 90 % (nivel por omision de JASP). Pp y Ppk coinciden con
     la salida de JASP 0.19 (gl = N - 1 = 14). Cp y Cpk usan los gl de la
     version actual de JASP (commit af2f957, 12-nov-2026): f(5) · k(n - 1) =
     0.95 · 12 = 11.4. JASP 0.19 daba 0.699-1.577 y 0.526-1.283 porque tenia
     los papeles de k y n invertidos (0.9 · 5 · (3 - 1) = 9 gl). Referencias
     recalculadas con scipy.stats.chi2 / norm. */
  test('capacidad: intervalos de Cp, Cpk, Pp y Ppk como JASP', function () {
    var r = C.compute(jaspRows(), { lsl: 0, usl: 10, within: 'sbar', conf: 0.90 });
    near(r.dfWithin, 11.4, 1e-12, 'gl corto plazo con s-barra');
    near(r.intervals.cp.lo, 0.74876, 5e-5, 'Cp inferior');
    near(r.intervals.cp.hi, 1.53136, 5e-5, 'Cp superior');
    near(r.intervals.cpk.lo, 0.56234, 5e-5, 'Cpk inferior');
    near(r.intervals.cpk.hi, 1.24687, 5e-5, 'Cpk superior');
    near(r.intervals.pp.lo, 0.823, 5e-4, 'Pp inferior (JASP)');
    near(r.intervals.pp.hi, 1.563, 5e-4, 'Pp superior (JASP)');
    near(r.intervals.ppk.lo, 0.619, 5e-4, 'Ppk inferior (JASP)');
    near(r.intervals.ppk.hi, 1.271, 5e-4, 'Ppk superior (JASP)');
    assert(C.compute(jaspRows(), { lsl: 0, usl: 10 }).conf === 0.90, 'confianza por omisión: 90 %');
  });

  test('capacidad: grados de libertad de sigma dentro según el método', function () {
    near(C.compute(jaspRows(), { lsl: 0, usl: 10 }).dfWithin, 10.8, 1e-12, 'R-barra: 0.9 · k(n − 1)');
    var ind = JASP.map(function (v, i) { return { part: String(i + 1), value: v }; });
    near(C.compute(ind, { lsl: 0, usl: 10 }).dfWithin, 0.9 * 14, 1e-12, 'individuales: 0.9 · (N − 1) rangos móviles');
  });

  /* Estudio real 012CP200AA (Effort palette test), 76 individuales, LSL 5.5.
     Referencia: reporte de JASP del 7-dic-2026 que trajo el usuario. */
  var EFFORT = [12.78, 14.06, 15.07, 13.83, 11.3, 13.69, 13.05, 12.06, 10.84, 11.84, 14.28, 13.12, 13.84, 10.21,
    14.29, 14.75, 13.04, 13.91, 14.05, 12.27, 11.84, 13.26, 12.94, 12.61, 13.96, 13.36, 14.28, 14.05, 12.01, 12.91,
    14.4, 12.37, 13.78, 12.96, 13.61, 13.65, 13.51, 12.58, 12.98, 11.33, 11.64, 12.21, 13.67, 14.97, 11.71, 12.71,
    14.21, 13.33, 12.81, 13.33, 13.74, 12.6, 10.92, 13.44, 14.135, 13.58, 13, 13.5, 11.72, 11.713, 11.86, 11.75,
    12.35, 13.38, 13.3, 15.35, 10.96, 12.55, 12.01, 12.42, 13.14, 13.28, 12.08, 10.53, 11.58, 13.23];
  test('capacidad I-MR unilateral: estudio 012CP200AA igual que JASP', function () {
    var rows = EFFORT.map(function (v, i) { return { part: String(i + 1), value: v }; });
    var r = C.compute(rows, { lsl: 5.5 });
    near(r.within.k, 2.444, 5e-4, 'Cpk');
    near(r.overall.k, 2.247, 5e-4, 'Ppk');
    near(r.sigmaWithin, 1.015, 5e-4, 'σ dentro');
    near(r.sigmaOverall, 1.103, 5e-4, 'σ total');
    near(r.intervals.cpk.lo, 2.092, 5e-4, 'Cpk inferior');
    near(r.intervals.cpk.hi, 2.796, 5e-4, 'Cpk superior');
    near(r.intervals.ppk.lo, 1.939, 5e-4, 'Ppk inferior');
    near(r.intervals.ppk.hi, 2.556, 5e-4, 'Ppk superior');
    near(r.normality.a2, 0.331, 5e-4, 'AD');
    near(r.normality.p, 0.509, 5e-4, 'p de AD');
    var out = r.charts.dispersion.signals.map(function (s) { return s.index; }).sort(function (a, b) { return a - b; });
    assert(out.join(',') === '14,66', 'señales en los rangos móviles de los puntos 15 y 67 (JASP): ' + out.join(','));
  });

  test('capacidad: Cpm con valor objetivo, y su intervalo', function () {
    var r = C.compute(jaspRows(), { lsl: 0, usl: 10, within: 'sbar', conf: 0.90, target: 5 });
    near(r.cpm.value, 0.9731236802019039, 1e-12, 'Cpm');
    near(r.cpm.interval.lo, 0.698268900252749, 1e-9, 'Cpm inferior');
    near(r.cpm.interval.hi, 1.2366448438131736, 1e-9, 'Cpm superior');
    assert(C.compute(jaspRows(), { lsl: 0, usl: 10 }).cpm === null, 'sin objetivo no hay Cpm');
  });

  test('capacidad: un límite físico no tiene índice, PPM ni Cp', function () {
    var r = C.compute(jaspRows(), { lsl: 0, usl: 10, within: 'sbar', lslBoundary: true });
    assert(r.within.p === null && r.overall.p === null, 'sin Cp ni Pp');
    assert(r.within.lower === null, 'sin CPL');
    near(r.within.k, r.within.upper, 1e-12, 'Cpk = CPU');
    assert(r.intervals.cp === null, 'sin intervalo de Cp');
    assert(r.intervals.cpk !== null, 'Cpk sí tiene intervalo');
    assert(r.ppmWithin.below === null && r.ppmObserved.below === null, 'sin PPM debajo del límite físico');
    var both = C.compute(jaspRows(), { lsl: 0, usl: 10, lslBoundary: true, uslBoundary: true, target: 5 });
    assert(both.within === null && both.cpm === null, 'dos límites físicos: sin índices');
  });

  test('capacidad: banda de confianza de la gráfica de probabilidad', function () {
    var r = C.compute(jaspRows(), { lsl: 0, usl: 10 });
    assert(r.probability.length === 15, '15 puntos');
    r.probability.forEach(function (q) {
      assert(q.lo < q.fit && q.fit < q.hi, 'la recta queda dentro de la banda');
      near(q.hi - q.fit, 1.959963984540054 * r.sigmaOverall * Math.sqrt(1 / 15 + q.theoretical * q.theoretical / 30), 1e-12, 'ancho');
    });
  });

  test('capacidad: c4 y las constantes de la carta s coinciden con las tablas', function () {
    near(C.c4(2), 0.7979, 1e-4, 'c4(2)');
    near(C.c4(5), 0.9400, 1e-4, 'c4(5)');
    near(C.c4(10), 0.9727, 1e-4, 'c4(10)');
    var k5 = C.sConstants(5);
    near(k5.A3, 1.427, 1e-3, 'A3(5)'); near(k5.B4, 2.089, 1e-3, 'B4(5)'); assert(k5.B3 === 0, 'B3(5) = 0');
    var k10 = C.sConstants(10);
    near(k10.B3, 0.284, 1e-3, 'B3(10)'); near(k10.B4, 1.716, 1e-3, 'B4(10)');
  });

  test('capacidad: R-barra/d2 es el método por omisión', function () {
    var r = C.compute(jaspRows(), { lsl: 0, usl: 10 });
    assert(r.meta.chart === 'Xbar-R', 'carta X-barra y R');
    near(r.sigmaWithin, 1.4330753797649756, 1e-12, 'σ dentro = R-barra / d2');
  });

  test('capacidad: datos no normales se publican sin clasificar', function () {
    var skew = [];
    for (var i = 0; i < 60; i++) skew.push(Math.round(100 * Math.exp(((i * 37) % 60) / 60 * 2.2 - 1.1)) / 100);
    var rows = skew.map(function (v, i) { return { part: String(i + 1), value: v }; });
    var r = C.compute(rows, { usl: 20 });
    assert(r.normal === false, 'AD rechaza: p = ' + r.normality.p);
    assert(r.assessment.cpk === null, 'sin clasificación');
    assert(r.warnings.some(function (w) { return w.indexOf('Anderson-Darling contra la normal') === 0; }), r.warnings.join(' | '));
  });
})(typeof window !== 'undefined' ? window : globalThis);
