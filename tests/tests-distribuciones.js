/* ============================================================================
 * tests-distribuciones.js - Identificacion de distribucion (fase 3).
 *
 * Referencias calculadas con SciPy 1.18 el 6-dic-2026 (scipy.stats.*.fit con
 * loc = 0, boxcox_normmax con method='mle', goodness_of_fit con
 * statistic='ad' y 4000 muestras). Los datos son muestras de numpy (semilla 7)
 * redondeadas a 4 decimales.
 *
 * El valor p por simulacion tiene error de Monte Carlo: con 1000 muestras del
 * lado del motor y 4000 del de SciPy se exige coincidir a 0.035.
 * ==========================================================================*/
(function (global) {
  'use strict';
  var T = global.MSATestKit, test = T.test, near = T.near, assert = T.assert;
  var D = global.MSADist;

  var WEIB = [1.387, 2.2705, 3.5734, 2.4162, 4.6599, 0.8825, 2.1469, 1.6626, 3.1252, 1.9925, 6.1225, 2.8277, 5.1855, 4.0194, 3.2457, 3.3413, 2.2441, 1.6038, 1.4276, 0.8968, 4.7788, 2.3299, 1.5433, 3.5041, 2.1469, 2.8653, 4.9489, 1.3201, 2.7985, 0.8305, 1.8297, 2.322, 1.4608, 0.2541, 1.6536, 4.0929, 3.4581, 2.1549, 1.2596, 4.6529, 3.5587, 6.4191, 1.9701, 4.6206, 0.5885, 0.5199, 0.406, 0.5913, 1.9105, 0.6334, 3.8264, 0.4433, 2.0353, 1.2653, 2.7246, 0.4135, 2.1533, 5.4082, 3.1958, 1.7288, 3.8944, 2.4694, 1.1262, 4.0769, 0.7093, 3.9071, 4.407, 2.9905, 1.6795, 4.3995];
  var GAMMA = [5.0473, 3.0078, 0.7504, 3.5997, 2.5545, 1.5831, 2.7027, 0.7506, 2.9086, 1.4173, 1.4052, 3.4541, 3.8279, 9.4132, 5.2556, 3.0045, 2.1804, 2.8665, 2.4728, 2.9893, 1.819, 6.6949, 1.2018, 6.0107, 3.1333, 3.1132, 4.3205, 1.3518, 1.8305, 1.0956, 3.0182, 8.1455, 2.1748, 3.8825, 3.5792, 3.2081, 2.5114, 6.1995, 3.0219, 2.027, 5.4861, 4.6311, 3.4994, 2.6328, 7.3372, 2.9144, 1.9039, 4.2019, 2.3744, 2.8976, 2.2942, 2.6003, 0.7924, 1.5913, 1.7063, 2.4319, 3.4452, 1.4119, 9.371, 2.6342, 3.7396, 1.2763, 1.5239, 7.3838, 4.3226, 2.6457, 1.012, 7.2165, 1.4767, 2.1085, 2.6296, 3.6868, 2.9513, 2.8636, 8.7528, 3.1498, 3.9051, 0.9576, 4.7339, 0.6979, 1.8386, 10.4701, 1.6941, 2.9192, 1.2254, 1.226, 5.7924, 2.1576, 2.7692, 2.3867];
  var EXPO = [1.0518, 3.547, 1.1587, 1.2091, 0.3343, 1.7515, 4.7668, 4.3221, 0.218, 3.5126, 2.6811, 3.8587, 4.7641, 2.1726, 1.7029, 3.8447, 2.7481, 0.802, 2.5545, 0.8269, 2.4169, 1.2961, 0.7162, 0.8491, 0.023, 3.903, 1.2562, 0.7859, 1.2761, 2.643, 1.529, 0.8372, 2.259, 1.8926, 4.8186, 0.1882, 1.9549, 1.7198, 2.5406, 0.1104, 0.7063, 0.3257, 1.0109, 4.2077, 0.4394, 2.3669, 4.5781, 1.9276, 1.7805, 5.204];
  var LOGIS = [4.8631, 5.4912, 6.509, 5.745, 5.5833, 4.62, 5.2344, 4.5782, 6.0684, 4.5123, 4.8663, 6.1279, 5.0146, 4.3279, 6.5632, 4.5145, 6.6938, 6.2965, 4.7884, 5.9095, 1.665, 4.5518, 6.8181, 5.3209, 5.2323, 5.6845, 5.7431, 5.3376, 4.6798, 3.5071, 4.1174, 4.1188, 4.7212, 11.9674, 4.3922, 4.7887, 4.4748, 5.3286, 7.9011, 7.0813, 4.4983, 3.9896, 7.0348, 4.9753, 5.7794, 2.4628, 6.8709, 4.2137, 4.9781, 3.6013, 4.6782, 6.5719, 6.5686, 4.8946, 6.1966, 4.8319, 4.4822, 5.1841, 3.6221, 4.2304];

  function cand(r, id) { return r.candidates.filter(function (c) { return c.id === id; })[0]; }

  test('Weibull: parámetros MLE, AD y p contra SciPy', function () {
    var c = cand(D.analyze(WEIB), 'weibull');
    near(c.params[0].value, 1.7596623476133977, 1e-4, 'forma');
    near(c.params[1].value, 2.876980859253301, 1e-4, 'escala');
    near(c.ad, 0.2760843545644178, 1e-4, 'AD');
    near(c.p, 0.6915771057235691, 0.035, 'p por simulación');
  });

  test('Gamma: parámetros MLE, log-verosimilitud, AD y p contra SciPy', function () {
    var c = cand(D.analyze(GAMMA), 'gamma');
    near(c.params[0].value, 2.8911000751222007, 1e-5, 'forma');
    near(c.params[1].value, 1.134522778064073, 1e-5, 'escala');
    near(c.logL, -175.53397325413206, 1e-4, 'lnL');
    near(c.aic, 4 - 2 * -175.53397325413206, 1e-3, 'AIC');
    near(c.ad, 0.8660496314676891, 1e-4, 'AD');
    near(c.p, 0.027243189202699324, 0.035, 'p por simulación');
  });

  test('Exponencial y logística: p por simulación contra SciPy', function () {
    near(cand(D.analyze(EXPO), 'exponential').p, 0.05273681579605099, 0.035, 'exponencial');
    var l = cand(D.analyze(LOGIS), 'logistic');
    near(l.params[0].value, 5.165673724001644, 1e-4, 'ubicación');
    near(l.params[1].value, 0.7014536129588799, 1e-4, 'escala');
    near(l.p, 0.06073481629592602, 0.035, 'p logística');
  });

  test('Lognormal: AD es el de la normal sobre ln x', function () {
    near(cand(D.analyze(GAMMA), 'lognormal').ad, 0.42401621491609376, 1e-4, 'AD lognormal');
  });

  test('Box-Cox: lambda de máxima verosimilitud contra SciPy', function () {
    near(cand(D.analyze(WEIB), 'boxcox').lambda, 0.49329040175625927, 1e-3, 'lambda Weibull');
    near(cand(D.analyze(GAMMA), 'boxcox').lambda, 0.010230623671503375, 1e-3, 'lambda gamma');
  });

  test('Funciones auxiliares: cuantil gamma y digamma contra SciPy', function () {
    near(D.gammaInv(0.00135, 2.5), 0.11897927672981984, 1e-7, 'gamma.ppf(0.00135, 2.5)');
    near(D.gammaInv(0.5, 0.7), 0.4074237484764413, 1e-7, 'gamma.ppf(0.5, 0.7)');
    near(D.gammaInv(0.99865, 8), 19.173571349265437, 1e-6, 'gamma.ppf(0.99865, 8)');
    [[0.3, -3.502524222200133], [1, -0.5772156649015329], [4.5, 1.388870926359529], [20, 2.970523992242149]].forEach(function (q) {
      near(D.digamma(q[0]), q[1], 1e-9, 'digamma(' + q[0] + ')');
    });
  });

  test('Cuantil y CDF de cada candidata son inversas', function () {
    var r = D.analyze(GAMMA);
    r.candidates.forEach(function (c) {
      if (!c.quantile) return;
      [0.00135, 0.1, 0.5, 0.9, 0.99865].forEach(function (p) {
        near(c.cdf(c.quantile(p)), p, 1e-6, c.id + ' en p = ' + p);
      });
    });
  });

  test('Mismos datos, mismo p: la semilla sale de los datos', function () {
    var a = cand(D.analyze(GAMMA), 'weibull').p, b = cand(D.analyze(GAMMA.slice().reverse()), 'weibull').p;
    assert(a === b, 'p cambió al reordenar: ' + a + ' contra ' + b);
  });

  test('Mejor ajuste: AIC más bajo entre las que no se rechazan', function () {
    var r = D.analyze(WEIB);
    var ok = r.candidates.filter(function (c) { return c.fits; });
    assert(ok.length > 0, 'alguna se ajusta');
    var min = ok.reduce(function (m, c) { return c.aic < m.aic ? c : m; });
    assert(r.best === min.id, 'best = ' + r.best + ', esperado ' + min.id);
  });

  test('Datos con negativos: las familias positivas no se ajustan y lo dicen', function () {
    var x = LOGIS.map(function (v) { return v - 6; });
    var r = D.analyze(x);
    ['lognormal', 'weibull', 'gamma', 'exponential', 'boxcox'].forEach(function (id) {
      var c = cand(r, id);
      assert(!c.ad && /mayores que cero/.test(c.reason), id + ' no debía ajustarse');
    });
    assert(cand(r, 'normal').ad > 0 && cand(r, 'logistic').ad > 0, 'normal y logística sí');
  });

  test('Menos de 8 datos o todos iguales: error claro', function () {
    var e1 = null, e2 = null;
    try { D.analyze([1, 2, 3]); } catch (e) { e1 = e.message; }
    try { D.analyze([5, 5, 5, 5, 5, 5, 5, 5, 5]); } catch (e) { e2 = e.message; }
    assert(/al menos 8/.test(e1), e1);
    assert(/mismo valor/.test(e2), e2);
  });

  /* Capacidad no normal: Ppk por percentiles con el modelo de mejor ajuste.
     Referencia: scipy.stats.gamma.fit(x, floc=0) y gamma.ppf / gamma.sf. */
  var PLANICIDAD = [0.026, 0.064, 0.039, 0.048, 0.056, 0.059, 0.065, 0.016, 0.054, 0.046, 0.074, 0.097, 0.067, 0.039,
    0.027, 0.043, 0.032, 0.055, 0.036, 0.058, 0.103, 0.04, 0.054, 0.019, 0.065, 0.062, 0.051, 0.079, 0.037, 0.094,
    0.057, 0.055, 0.044, 0.061, 0.036, 0.079, 0.095, 0.026, 0.089, 0.029, 0.024, 0.025, 0.034, 0.097, 0.054, 0.07,
    0.073, 0.044, 0.038, 0.067, 0.051, 0.066, 0.088, 0.071, 0.041, 0.103, 0.03, 0.033, 0.013, 0.101, 0.045, 0.037,
    0.044, 0.034, 0.089, 0.117, 0.041, 0.11, 0.07, 0.048, 0.082, 0.052, 0.051, 0.096, 0.07, 0.025, 0.054, 0.028,
    0.058, 0.043];
  function capRows(x) {
    return x.map(function (v, i) { return { operator: 'Proceso', part: 'Subgrupo ' + (i + 1), replicate: 1, value: v }; });
  }

  test('Capacidad no normal: gamma de mejor ajuste y Ppk por percentiles contra SciPy', function () {
    var r = global.MSACapability.compute(capRows(PLANICIDAD), { usl: 0.15 });
    assert(r.normal === false, 'AD rechaza la normal');
    assert(r.nonNormal && r.nonNormal.model === 'gamma', 'modelo: ' + (r.nonNormal && r.nonNormal.model));
    near(r.nonNormal.ppk, 0.9092697269527441, 1e-4, 'Ppk = PPU');
    near(r.nonNormal.ppm.above, 2589.6448828691755, 0.5, 'PPM arriba de USL');
    assert(r.nonNormal.pp === null && r.nonNormal.ppl === null, 'unilateral: sin Pp ni PPL');
  });

  test('Capacidad no normal con dos límites: PPL y PPU contra SciPy', function () {
    var r = global.MSACapability.compute(capRows(PLANICIDAD), { lsl: 0, usl: 0.15 });
    near(r.nonNormal.ppl, 1.2126877699847785, 1e-4, 'PPL');
    near(r.nonNormal.ppu, 0.9092697269527441, 1e-4, 'PPU');
    near(r.nonNormal.ppk, 0.9092697269527441, 1e-4, 'Ppk = el menor');
  });

  test('Capacidad normal: no se busca otra distribución', function () {
    var x = []; for (var i = 0; i < 60; i++) x.push(10 + 0.1 * Math.sin(i * 1.7) + 0.05 * Math.cos(i * 0.9));
    var r = global.MSACapability.compute(capRows(x), { lsl: 9.5, usl: 10.5 });
    if (r.normal !== false) assert(r.nonNormal === null, 'sin modelo no normal cuando AD no rechaza');
  });
})(typeof window !== 'undefined' ? window : globalThis);
