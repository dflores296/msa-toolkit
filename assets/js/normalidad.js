/* ============================================================================
 * normalidad.js - Diagnostico de normalidad (fase 1 de la propuesta).
 *
 * Dos usos, con reglas distintas:
 *
 *  - Residuos del Gage R&R (diagnoseResiduals). Los residuos de una celda
 *    suman cero, asi que no son independientes: con 2 replicas salen en
 *    pares -d, +d por construccion. Una prueba de normalidad sobre ellos no
 *    tiene el valor p que promete, y por eso aqui NO se publica veredicto:
 *    solo los datos de la grafica Q-Q, los de residuos contra ajustados y
 *    avisos sobre lo que si se puede leer (empates por resolucion gruesa y
 *    mediciones que se alejan de su celda).
 *
 *  - Datos de proceso (andersonDarling, moments). Ahi las observaciones si
 *    son independientes y la prueba de Anderson-Darling aplica tal cual. La
 *    usa la capacidad (fase 2).
 *
 * Modulo puro: sin DOM, sin librerias. Depende de MSAStats.
 * ==========================================================================*/
(function (global) {
  'use strict';

  function mean(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function sd(a) {
    var m = mean(a), s = 0;
    for (var i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }
  function finite(values) { return values.map(Number).filter(function (x) { return isFinite(x); }); }

  /* ------------------------------------------------------------------------
   * Posiciones de graficado de Blom: (i - 3/8) / (n + 1/4). Es la convencion
   * mas usada para graficas Q-Q normales; la recta de referencia sale de la
   * media y la desviacion estandar de los datos.
   * ----------------------------------------------------------------------*/
  function qqPoints(values) {
    var v = finite(values).sort(function (a, b) { return a - b; });
    var n = v.length;
    return v.map(function (y, i) {
      return { theoretical: global.MSAStats.normalInv((i + 1 - 0.375) / (n + 0.25)), value: y };
    });
  }

  /* ------------------------------------------------------------------------
   * Momentos: sesgo G1 y curtosis en exceso G2, con la correccion de muestra
   * (las mismas que SKEW y KURT de Excel, y scipy con bias=False).
   * ----------------------------------------------------------------------*/
  function moments(values) {
    var v = finite(values), n = v.length;
    if (n < 4) return { n: n, mean: n ? mean(v) : NaN, sd: n > 1 ? sd(v) : NaN, skewness: NaN, kurtosis: NaN };
    var m = mean(v), s = sd(v), s3 = 0, s4 = 0;
    if (!(s > 0)) return { n: n, mean: m, sd: s, skewness: NaN, kurtosis: NaN };
    v.forEach(function (x) { var z = (x - m) / s; s3 += z * z * z; s4 += z * z * z * z; });
    var g1 = n / ((n - 1) * (n - 2)) * s3;
    var g2 = n * (n + 1) / ((n - 1) * (n - 2) * (n - 3)) * s4 - 3 * (n - 1) * (n - 1) / ((n - 2) * (n - 3));
    return { n: n, mean: m, sd: s, skewness: g1, kurtosis: g2 };
  }

  /* ------------------------------------------------------------------------
   * Anderson-Darling contra la normal con media y varianza estimadas.
   *   A2  = -n - (1/n) sum (2i-1) [ln F(z_i) + ln(1 - F(z_(n+1-i)))]
   *   A2* = A2 (1 + 0.75/n + 2.25/n^2)
   * Valor p por las formulas de D'Agostino y Stephens (1986), las mismas de
   * nortest::ad.test en R. Requiere al menos 8 datos.
   * ----------------------------------------------------------------------*/
  function andersonDarling(values) {
    var v = finite(values).sort(function (a, b) { return a - b; });
    var n = v.length;
    if (n < 8) return { n: n, a2: NaN, a2Adjusted: NaN, p: NaN, reason: 'Se necesitan al menos 8 datos.' };
    var m = mean(v), s = sd(v);
    if (!(s > 0)) return { n: n, a2: NaN, a2Adjusted: NaN, p: NaN, reason: 'Todos los datos son iguales.' };
    var F = v.map(function (x) {
      var f = global.MSAStats.normalCDF((x - m) / s);
      return Math.min(Math.max(f, 1e-300), 1 - 1e-16);
    });
    var sum = 0;
    for (var i = 0; i < n; i++) sum += (2 * i + 1) * (Math.log(F[i]) + Math.log(1 - F[n - 1 - i]));
    var a2 = -n - sum / n;
    var aa = a2 * (1 + 0.75 / n + 2.25 / (n * n));
    var p;
    if (aa < 0.2) p = 1 - Math.exp(-13.436 + 101.14 * aa - 223.73 * aa * aa);
    else if (aa < 0.34) p = 1 - Math.exp(-8.318 + 42.796 * aa - 59.938 * aa * aa);
    else if (aa < 0.6) p = Math.exp(0.9177 - 4.279 * aa - 1.38 * aa * aa);
    else p = Math.exp(1.2937 - 5.709 * aa + 0.0186 * aa * aa);
    return { n: n, a2: a2, a2Adjusted: aa, p: Math.min(1, Math.max(0, p)), reason: null };
  }

  /* ------------------------------------------------------------------------
   * Resolucion observada: cuantos valores distintos hay y el escalon mas fino
   * entre ellos. La tolerancia relativa evita contar como distintos dos
   * numeros que solo difieren por el ruido del punto flotante.
   * ----------------------------------------------------------------------*/
  function resolution(values) {
    var v = finite(values).sort(function (a, b) { return a - b; });
    if (!v.length) return { distinct: 0, step: null };
    var span = v[v.length - 1] - v[0];
    var eps = Math.max(span, Math.abs(v[0]), 1) * 1e-9;
    var uniq = [v[0]];
    for (var i = 1; i < v.length; i++) if (v[i] - uniq[uniq.length - 1] > eps) uniq.push(v[i]);
    var step = null;
    for (var j = 1; j < uniq.length; j++) {
      var g = uniq[j] - uniq[j - 1];
      if (step === null || g < step) step = g;
    }
    return { distinct: uniq.length, step: step };
  }

  function fmt(x, d) { return Number(x).toFixed(d); }
  function plural(n, uno, varios) { return n === 1 ? uno : varios; }

  /* ------------------------------------------------------------------------
   * diagnoseResiduals(residuals, words)
   *   residuals: result.residuals de MSAAnova o MSANested
   *              { items: [{operator, part, row, value, fitted, residual}],
   *                df, model: 'celda' | 'aditivo', replicates }
   *   words:     { part: 'pieza' | 'lote' } (opcional)
   * Devuelve los datos de las dos graficas, los avisos (solo lo que pide
   * revisar la captura: residuos todos en cero o mediciones atipicas) y las
   * notas de lectura (resolucion gruesa, pares con 2 replicas, modelo). Sin
   * veredicto.
   * ----------------------------------------------------------------------*/
  var OUTLIER_Z = 3;

  function diagnoseResiduals(res, words) {
    words = words || {};
    var partWord = words.part || 'pieza';
    var items = (res && res.items) || [];
    var n = items.length;
    var ss = 0;
    items.forEach(function (it) { ss += it.residual * it.residual; });
    var se = res && res.df > 0 ? Math.sqrt(ss / res.df) : NaN;

    var sorted = items.slice().sort(function (a, b) { return a.residual - b.residual; });
    var qq = sorted.map(function (it, i) {
      return { theoretical: global.MSAStats.normalInv((i + 1 - 0.375) / (n + 0.25)), residual: it.residual,
               operator: it.operator, part: it.part };
    });
    var vsFitted = items.map(function (it) {
      return { fitted: it.fitted, residual: it.residual, operator: it.operator, part: it.part };
    });

    var resol = resolution(items.map(function (it) { return it.residual; }));
    var values = resolution(items.map(function (it) { return it.value; }));
    var outliers = !(se > 0) ? [] : items.filter(function (it) {
      return Math.abs(it.residual / se) > OUTLIER_Z;
    }).map(function (it) {
      return { operator: it.operator, part: it.part, row: it.row, value: it.value,
               residual: it.residual, z: it.residual / se };
    });

    var warnings = [], notes = [];
    if (n && !(se > 0)) {
      warnings.push('Todos los residuos son cero: cada ' + partWord + ' dio la misma lectura en todas sus ' +
        'réplicas, así que no hay nada que graficar.');
    } else if (n) {
      /* Resolucion gruesa: pocas lecturas distintas hacen que la grafica Q-Q
         salga en escalones. Se avisa cuando hay menos valores distintos de
         medicion que un tercio de las mediciones. */
      if (values.distinct < n / 3) {
        notes.push('Solo ' + values.distinct + ' ' + plural(values.distinct, 'valor distinto', 'valores distintos') +
          ' en ' + n + ' mediciones: la resolución del registro es gruesa y la gráfica Q-Q sale en ' +
          'escalones. Eso no es un problema de normalidad, es del escalón de lectura.');
      }
      outliers.forEach(function (o) {
        warnings.push('La medición ' + fmt(o.value, 4).replace(/\.?0+$/, '') + ' de ' + o.operator + ' en ' +
          partWord + ' ' + o.part + ' se aleja ' + fmt(Math.abs(o.z), 1) + ' desviaciones del valor ' +
          'ajustado. Revisa si es un error de captura.');
      });
    }
    if (res && res.replicates === 2) {
      notes.push('Con 2 réplicas, los residuos de cada celda salen en pares iguales y de signo contrario: ' +
        'la gráfica Q-Q se ve simétrica por construcción, no porque los datos sean normales.');
    }
    if (res && res.model === 'aditivo') {
      notes.push('La interacción se agrupó con la repetibilidad, así que el valor ajustado es el del modelo ' +
        'sin interacción (media del operador + media de la ' + partWord + ' − media global).');
    }
    notes.push('Los residuos de una celda no son independientes entre sí, por eso esta revisión no da ' +
      'un dictamen de normalidad: las gráficas sirven para ver patrones, colas largas o datos atípicos.');

    return {
      n: n, df: res ? res.df : null, standardError: se,
      qq: qq, line: { slope: se, intercept: 0 },
      vsFitted: vsFitted,
      distinctValues: values.distinct, step: values.step,
      distinctResiduals: resol.distinct,
      outliers: outliers,
      moments: moments(items.map(function (it) { return it.residual; })),
      warnings: warnings, notes: notes
    };
  }

  global.MSANormality = {
    qqPoints: qqPoints, moments: moments, andersonDarling: andersonDarling,
    resolution: resolution, diagnoseResiduals: diagnoseResiduals, OUTLIER_Z: OUTLIER_Z
  };
})(typeof window !== 'undefined' ? window : globalThis);
