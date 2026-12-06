/* ============================================================================
 * tests-normalidad.js - Fase 1: residuos del Gage R&R y diagnostico de
 * normalidad.
 *
 * Contra que se valida:
 *
 *   1. CUANTIL NORMAL contra valores de scipy.stats.norm.ppf.
 *   2. ANDERSON-DARLING contra scipy.stats.anderson (el estadistico A2) y
 *      contra las formulas de D'Agostino y Stephens evaluadas aparte (el
 *      valor p). Mismos datos, dos implementaciones independientes.
 *   3. SESGO Y CURTOSIS contra scipy.stats.skew / kurtosis con bias=False.
 *   4. RESIDUOS DEL AIAG: su suma de cuadrados tiene que ser exactamente la
 *      del termino de error del modelo que se ajusto. En el AIAG la
 *      interaccion se agrupa (p = 0.974), asi que el error es
 *      SC_Interaccion + SC_Repetibilidad = 0.3590 + 2.7589 = 3.1179 con 78 gl.
 *   5. PROPIEDADES: residuo + ajustado = medicion; con 2 replicas los
 *      residuos de una celda salen en pares -d, +d; cambiar de unidades
 *      escala los residuos y no cambia el estadistico AD.
 *
 * Los valores de referencia se calcularon con SciPy 1.18 el 6-dic-2026.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var T = global.MSATestKit;
  var test = T.test, near = T.near, assert = T.assert;
  var N = global.MSANormality, S = global.MSAStats;

  /* Muestra lognormal (semilla 7 de numpy, redondeada a 4 decimales): sesgada
     a la derecha a proposito, para que AD tenga algo que rechazar. */
  var LOGNORMAL = [1.0007, 1.1963, 0.8483, 0.586, 0.7612, 0.5516, 1.0367, 2.2347, 0.7443, 0.6892,
    1.3417, 1.2388, 1.0653, 0.5722, 0.9826, 1.5177, 0.4464, 0.7599, 0.3196, 0.4613, 0.3312, 0.8684,
    0.4674, 1.1768, 1.0986, 0.8939, 0.2209, 0.7238, 0.9713, 1.0703, 0.3993, 0.7508, 0.5559, 0.6155,
    1.8899, 0.616, 0.9807, 1.7, 0.7046, 0.9352];

  function aiagRows() {
    if (typeof global.AIAG_ROWS === 'function') return global.AIAG_ROWS();
    if (typeof require !== 'undefined') {
      var d = require('../datasets/aiag-msa4.json');
      return d.rows || d.data;
    }
    return null;
  }

  test('normalidad: el cuantil normal coincide con scipy', function () {
    [[1e-10, -6.361340902404056], [0.001, -3.090232306167813], [0.025, -1.9599639845400545],
     [0.3, -0.5244005127080409], [0.975, 1.959963984540054], [0.999999, 4.753424308817087]]
      .forEach(function (c) { near(S.normalInv(c[0]), c[1], 1e-8, 'normalInv(' + c[0] + ')'); });
    near(S.normalInv(0.5), 0, 1e-8, 'mediana');
    assert(S.normalInv(0) === -Infinity && S.normalInv(1) === Infinity, 'extremos');
    near(S.normalCDF(S.normalInv(0.123)), 0.123, 1e-12, 'ida y vuelta');
  });

  test('normalidad: Anderson-Darling de una lognormal coincide con scipy y se rechaza', function () {
    var ad = N.andersonDarling(LOGNORMAL);
    near(ad.a2, 0.7511618044344033, 1e-7, 'A2');
    near(ad.p, 0.04641195622741999, 1e-6, 'valor p');
    assert(ad.p < 0.05, 'una lognormal con sigma 0.6 y 40 datos se rechaza al 5 %');
  });

  test('normalidad: sesgo y curtosis coinciden con scipy (bias=False)', function () {
    var m = N.moments(LOGNORMAL);
    near(m.skewness, 1.1483866693457732, 1e-9, 'sesgo');
    near(m.kurtosis, 1.7697237677640514, 1e-9, 'curtosis en exceso');
  });

  test('normalidad: AD no cambia con un cambio de unidades', function () {
    var a = N.andersonDarling(LOGNORMAL);
    var b = N.andersonDarling(LOGNORMAL.map(function (x) { return 25.4 * x + 3; }));
    near(b.a2, a.a2, 1e-9, 'A2 invariante a escala y traslación');
  });

  test('normalidad: AD se niega con menos de 8 datos o con datos constantes', function () {
    assert(isNaN(N.andersonDarling([1, 2, 3]).p), 'pocos datos');
    assert(isNaN(N.andersonDarling([5, 5, 5, 5, 5, 5, 5, 5, 5]).p), 'sin variación');
  });

  test('residuos AIAG: suman el término de error del modelo agrupado', function () {
    var rows = aiagRows();
    assert(rows, 'dataset AIAG disponible');
    var r = global.MSAAnova.compute(rows, {});
    assert(r.residuals.model === 'aditivo', 'la interacción se agrupa en el AIAG');
    assert(r.residuals.df === 78, 'gl del error agrupado: 18 + 60 = 78, salió ' + r.residuals.df);
    var ss = 0;
    r.residuals.items.forEach(function (it) {
      ss += it.residual * it.residual;
      near(it.fitted + it.residual, it.value, 1e-12, 'ajustado + residuo = medición');
    });
    near(ss, 0.3590 + 2.7589, 1e-3, 'SC del error');
    var x = global.MSANormality.andersonDarling(r.residuals.items.map(function (it) { return it.residual; }));
    near(x.a2, 0.2905440661708525, 1e-7, 'A2 de los residuos contra scipy');
  });

  test('residuos AIAG con interacción forzada: el ajustado es el promedio de la celda', function () {
    var r = global.MSAAnova.compute(aiagRows(), { interaction: 'include' });
    assert(r.residuals.model === 'celda' && r.residuals.df === 60, 'modelo de celda con 60 gl');
    var ss = 0;
    r.residuals.items.forEach(function (it) { ss += it.residual * it.residual; });
    near(ss, 2.7589, 1e-3, 'SC de repetibilidad');
  });

  test('residuos: con 2 réplicas salen en pares -d, +d y se dice', function () {
    var rows = [];
    ['A', 'B'].forEach(function (op, oi) {
      [1, 2, 3, 4, 5].forEach(function (pt) {
        rows.push({ operator: op, part: 'P' + pt, value: pt + 0.1 * oi + 0.02 * pt });
        rows.push({ operator: op, part: 'P' + pt, value: pt + 0.1 * oi - 0.03 * (pt % 3) + 0.05 });
      });
    });
    var r = global.MSAAnova.compute(rows, { interaction: 'include' });
    var byCell = {};
    r.residuals.items.forEach(function (it) {
      (byCell[it.operator + '|' + it.part] = byCell[it.operator + '|' + it.part] || []).push(it.residual);
    });
    Object.keys(byCell).forEach(function (k) { near(byCell[k][0] + byCell[k][1], 0, 1e-12, 'par ' + k); });
    var d = N.diagnoseResiduals(r.residuals);
    assert(d.notes.some(function (n) { return n.indexOf('Con 2 réplicas') === 0; }), 'nota de pares');
  });

  test('residuos anidados: se miden contra el promedio de cada lote', function () {
    var rows = [];
    ['A', 'B', 'C'].forEach(function (op, oi) {
      [1, 2, 3].forEach(function (lote) {
        [0.01, -0.02, 0.015].forEach(function (e, k) {
          rows.push({ operator: op, part: String(lote), value: 10 + lote + 0.1 * oi + e * (k + lote) });
        });
      });
    });
    var r = global.MSANested.compute(rows, {});
    assert(r.residuals.model === 'celda' && r.residuals.df === 18, 'gl = 3·3·(3−1) = 18');
    var ss = 0;
    r.residuals.items.forEach(function (it) { ss += it.residual * it.residual; });
    var rep = r.anova.filter(function (x) { return x.source === 'Repetibilidad'; })[0];
    near(ss, rep.ss, 1e-12, 'SC de los residuos = SC de repetibilidad');
  });

  test('diagnóstico: un error de captura se señala con su operador y su pieza', function () {
    var rows = aiagRows().map(function (r) { return { operator: r.operator, part: r.part, value: r.value }; });
    rows[7].value = Number(rows[7].value) + 2.5;
    var r = global.MSAAnova.compute(rows, {});
    var d = N.diagnoseResiduals(r.residuals);
    assert(d.outliers.length >= 1, 'se detecta el atípico');
    assert(d.outliers.some(function (o) { return o.row === 7; }), 'y es el renglón alterado');
    assert(d.warnings.some(function (w) { return w.indexOf(rows[7].operator) >= 0 && w.indexOf('error de captura') >= 0; }),
      'el aviso nombra al operador: ' + d.warnings.join(' | '));
  });

  test('diagnóstico: con resolución gruesa, una nota explica los escalones', function () {
    var rows = [];
    ['A', 'B', 'C'].forEach(function (op) {
      for (var p = 1; p <= 10; p++) for (var k = 0; k < 3; k++) {
        rows.push({ operator: op, part: 'P' + p, value: (p % 3) + ((p + k) % 2) });
      }
    });
    var d = N.diagnoseResiduals(global.MSAAnova.compute(rows, {}).residuals);
    assert(d.notes.some(function (w) { return w.indexOf('resolución del registro es gruesa') >= 0; }), d.notes.join(' | '));
  });

  test('diagnóstico: el AIAG no dispara avisos y no publica veredicto', function () {
    var d = N.diagnoseResiduals(global.MSAAnova.compute(aiagRows(), {}).residuals);
    assert(d.warnings.length === 0, 'sin avisos: ' + d.warnings.join(' | '));
    assert(!('verdict' in d) && !('p' in d), 'no hay dictamen de normalidad');
    assert(d.qq.length === 90 && d.vsFitted.length === 90, 'una marca por medición');
    near(d.qq[0].theoretical, global.MSAStats.normalInv(0.625 / 90.25), 1e-12, 'posición de Blom');
  });
})(typeof window !== 'undefined' ? window : globalThis);
