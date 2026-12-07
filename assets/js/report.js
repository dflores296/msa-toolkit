/* ============================================================================
 * report.js - El encabezado del reporte impreso, como modelo puro.
 *
 * POR QUE EXISTE ESTE ARCHIVO
 *
 * El encabezado se armaba dentro de app.js leyendo el resultado a mano, y daba
 * por hecho la forma de respuesta de los metodos de variables. Un estudio de
 * atributos no tiene metrics.pctStudyVar, asi que `r.metrics.pctStudyVar
 * .toFixed(2)` lanzaba TypeError, la preparacion abortaba entera y el tercer
 * metodo se quedaba sin reporte (F-03 de la auditoria).
 *
 * El arreglo no es un `if` mas: es sacar la decision de que filas van en cada
 * metodo a una funcion SIN DOM, que se puede probar en Node contra los tres
 * resultados reales. Mientras eso viva pegado al DOM, la unica manera de
 * detectar el fallo es abrir el navegador e imprimir.
 *
 * TRES REGLAS QUE ESTA FUNCION HACE CUMPLIR
 *
 *   1. No se inventan para atributos campos propios de variables. Un estudio
 *      de concordancia no tiene componentes de varianza, y ponerle un renglon
 *      vacio de "% Study Variation" seria decir que existe y no se pudo.
 *   2. Lo que no aplica NO SE IMPRIME. No se imprime "Alfa: no aplica" ni
 *      "NDC: -": la fila entera desaparece. Alfa solo existe en el cruzado
 *      -- el anidado no tiene interaccion que probar y atributos no tiene
 *      ANOVA --, y el multiplicador y la especificacion solo en variables.
 *   3. Lo que SI aplica pero no se pudo calcular dice "No evaluable", nunca
 *      undefined, null ni NaN. Son dos cosas distintas y se leen distinto:
 *      una fila ausente dice "aqui no hay tal cosa"; "No evaluable" dice
 *      "esto existe y este estudio no lo determina".
 *
 * F-03.1 -- LA BRECHA QUE QUEDO ABIERTA
 *
 * La correccion de F-03 dedujo el metodo de `result.model`, y solo de ahi.
 * Con `result === null` -- la pagina se puede imprimir sin haber calculado --
 * no hay `model` del que deducirlo, asi que un estudio de ATRIBUTOS caia en
 * la rama de variables y se imprimia "3 operadores x 30 piezas = 270
 * mediciones", "Especificacion" y "Multiplicador". Es la regla 1 de arriba,
 * incumplida en el unico caso que la regla 1 no miraba.
 *
 * Ahora el metodo se resuelve por prioridad, en `studyKind`:
 *   a) si hay `result`, manda `result.model`;
 *   b) si no lo hay, manda `ctx.method`, que es el metodo activo en pantalla;
 *   c) si no hay ninguno de los dos, encabezado NEUTRAL: fecha, tamano sin
 *      adjetivar y "Sin calcular". Nada que presuponga una familia de metodo.
 *
 * No es un `if` mas en el sitio de siempre: `result.model` y `ctx.method` son
 * dos fuentes distintas de la misma verdad, y lo que faltaba era decir cual
 * manda cuando solo existe una.
 *
 * Sin dependencias. Sin DOM. Determinista. Reutilizable desde los tests.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var NO_EVAL = 'No evaluable';

  /** Numero -> texto, con "No evaluable" para null, undefined, NaN e Infinity. */
  function numOr(v, decimals, suffix) {
    if (v === null || v === undefined || typeof v !== 'number' || !isFinite(v)) return NO_EVAL;
    return v.toFixed(decimals === undefined ? 2 : decimals) + (suffix || '');
  }

  /** Texto -> texto, con "No evaluable" para vacio, null y undefined. */
  function textOr(v) {
    if (v === null || v === undefined) return NO_EVAL;
    var s = String(v).trim();
    return s === '' || s === 'undefined' || s === 'null' || s === 'NaN' ? NO_EVAL : s;
  }

  /* ------------------------------------------------------------------------
   * headerRows(result, ctx) -> [[etiqueta, valor], ...]
   *
   *   result  lo que devuelve el motor activo, o null si aun no se ha
   *           calculado nada (la pagina se puede imprimir sin resultados).
   *   ctx     los datos que solo viven en la pantalla, ya leidos por quien
   *           llama, para que esta funcion no toque el DOM:
   *             date          fecha ya formateada
   *             method        'cruzado' | 'anidado' | 'atributos'
   *             operators     numero de operadores o evaluadores capturados
   *             parts         piezas por operador (anidado) o piezas (resto)
   *             replicates    replicas por celda
   *             countLabel    'piezas' | 'lotes por operador'
   *             repCountLabel 'replicas' | 'muestras por lote'
   *             spec          etiqueta de la especificacion (solo variables)
   *             multiplier    '6' | '5.15'                (solo variables)
   *             alpha         '0.25' | '0.05' | '0.10'    (solo cruzado)
   *             rejectCategory  categoria de rechazo elegida (solo atributos)
   * ----------------------------------------------------------------------*/

  /* De que familia es este estudio, por prioridad (F-03.1).
     Devuelve 'atributos', 'variables' o null (nada de lo que fiarse). */
  function studyKind(result, c) {
    if (result && result.model) {                    // a) manda el resultado
      if (result.model === 'capability') return 'capacidad';
      if (result.model === 'distribution') return 'distribucion';
      return result.model === 'attribute' ? 'atributos' : 'variables';
    }
    var m = c && c.method;                           // b) manda el metodo activo
    if (m === 'atributos') return 'atributos';
    if (m === 'capacidad') return 'capacidad';
    if (m === 'distribucion') return 'distribucion';
    if (m === 'cruzado' || m === 'anidado') return 'variables';
    return null;                                     // c) neutral
  }

  /* Tamano del estudio. Las palabras cambian con la familia porque las cosas
     son otras: no hay operadores midiendo, hay evaluadores clasificando, y lo
     que sale de cada celda no es una medicion sino una clasificacion. Sin
     familia conocida no se adjetiva: se cuentan celdas y ya. */
  function sizeRow(c, kind) {
    var nOp = Number(c.operators) || 0, nPt = Number(c.parts) || 0, nRep = Number(c.replicates) || 0;
    var total = nOp * nPt * nRep;
    if (kind === null) return ['Estudio', nOp + ' × ' + nPt + ' × ' + nRep + ' = ' + total + ' celdas'];
    if (kind === 'distribucion') return ['Estudio', (nPt * nRep) + ' mediciones'];
    if (kind === 'capacidad') {
      return ['Estudio', nRep === 1 ? nPt + ' mediciones individuales'
        : nPt + ' subgrupos × ' + nRep + ' mediciones por subgrupo = ' + (nPt * nRep) + ' mediciones'];
    }
    var attr = kind === 'atributos';
    return ['Estudio',
      nOp + (attr ? ' evaluadores × ' : ' operadores × ') + nPt + ' ' +
      (c.countLabel || 'piezas') + ' × ' + nRep + ' ' + (c.repCountLabel || 'réplicas') + ' = ' +
      total + ' ' +
      (attr ? 'clasificaciones' : 'mediciones')];
  }

  /* F-05: un resultado que ya no corresponde a los datos capturados no es un
     resultado, es un recuerdo. Se trata como "sin calcular" -- ninguna cifra
     suya llega al papel -- y se dice por que, en vez de imprimir el
     encabezado viejo junto a un anexo de mediciones nuevas. */
  var STALE_TEXT = 'Resultados desactualizados: los datos cambiaron después de calcular. ' +
                   'Vuelve a calcular antes de usar este reporte.';

  function headerRows(result, ctx) {
    var c = ctx || {};
    var stale = !!c.stale && !!result;
    var effective = stale ? null : result;
    var kind = studyKind(effective, c);
    var rows = [['Fecha', textOr(c.date)]];
    rows.push(sizeRow(c, kind));
    if (stale) { rows.push(['Estado', STALE_TEXT]); return rows; }

    if (kind === 'atributos') {
      return effective ? attributeRows(rows, effective) : attributePendingRows(rows, c);
    }
    if (kind === 'variables') return variableRows(rows, effective, c);
    if (kind === 'capacidad') return capabilityRows(rows, effective, c);
    if (kind === 'distribucion') return distributionRows(rows, effective);
    return neutralRows(rows);
  }

  /* --- Atributos sin calcular (F-03.1) -----------------------------------
   * Lo unico que se sabe antes de calcular es el tamano del estudio, que
   * metodo esta activo y si ya se eligio la categoria de rechazo. Se imprime
   * eso y nada mas: ni especificacion, ni multiplicador, ni alfa, ni modelo,
   * ni NDC, ni % Study Variation -- no existen en concordancia -- y tampoco
   * kappa, efectividad, fuga ni falsa alarma, que existen pero todavia no se
   * han calculado y ponerlas en blanco seria decir que fallaron. */
  function attributePendingRows(rows, c) {
    rows.push(['Método', 'Attribute Agreement Analysis']);
    /* Mismo estado que el "sin elegir" de un estudio ya calculado (F-04),
       visto un momento antes: nadie la ha elegido todavia. */
    var reject = (c.rejectCategory === null || c.rejectCategory === undefined)
                 ? '' : String(c.rejectCategory).trim();
    rows.push(['Categoría de rechazo', reject ? '"' + reject + '"' : 'No seleccionada']);
    rows.push(['Estado', 'Sin calcular']);
    return rows;
  }

  /* --- Ni resultado ni metodo (F-03.1, caso c) ---------------------------
   * No se presupone familia: sin `result` y sin un `ctx.method` reconocible,
   * cualquier fila especifica seria una invencion. */
  /* --- Capacidad (fase 2) ------------------------------------------------ */
  function capabilityRows(rows, r, c) {
    rows.push(['Especificación', textOr(c.spec)]);
    if (c.target) rows.push(['Valor objetivo', String(c.target)]);
    if (!r) { rows.push(['Estado', 'Sin calcular']); return rows; }
    var two = function (v) { return v === null || v === undefined || !isFinite(v) ? NO_EVAL : v.toFixed(2); };
    var cls = function (t) { return t ? ' (' + String(t.label).split('(')[0].trim() + ')' : ' (sin clasificar)'; };
    rows.push(['Carta de control', ({ 'I-MR': 'I-MR', 'Xbar-R': 'X-barra y R', 'Xbar-S': 'X-barra y s' })[r.meta.chart] + ', ' +
      (r.stable ? 'sin señales' : (function (k) { return k + (k === 1 ? ' señal' : ' señales'); })(
        r.charts.location.signals.length + r.charts.dispersion.signals.length))]);
    rows.push(['Normalidad', isNaN(r.normality.p) ? NO_EVAL
      : 'Anderson-Darling, ' + (r.normality.p < 0.001 ? 'p < 0.001' : 'p = ' + r.normality.p.toFixed(3))]);
    if (r.within) {
      var I = r.intervals || {};
      var ivl = function (x) { return x ? ', intervalo ' + two(x.lo) + ' a ' + two(x.hi) : ''; };
      rows.push(['Cpk', two(r.within.k) + cls(r.assessment.cpk) + ivl(I.cpk)]);
      rows.push(['Ppk', two(r.overall.k) + cls(r.assessment.ppk) + ivl(I.ppk)]);
      if (r.within.p !== null) rows.push(['Cp / Pp', two(r.within.p) + ' / ' + two(r.overall.p)]);
      if (r.cpm) rows.push(['Cpm', two(r.cpm.value) + ' (objetivo ' + r.spec.target + ')' + ivl(r.cpm.interval)]);
      if (r.nonNormal) rows.push(['Ppk por percentiles', r.nonNormal.model
        ? two(r.nonNormal.ppk) + cls(r.nonNormal.assessment) + ', modelo ' + r.nonNormal.name
        : 'ninguna candidata con p ≥ 0.05']);
      if (I.cpk) rows.push(['Confianza de los intervalos', Math.round(100 * r.conf) + ' %']);
    }
    return rows;
  }

  /* --- Identificacion de distribucion: sin especificacion ni dictamen. */
  function distributionRows(rows, r) {
    if (!r) { rows.push(['Estado', 'Sin calcular']); return rows; }
    var best = null;
    r.candidates.forEach(function (c) { if (c.id === r.best) best = c; });
    rows.push(['Mejor ajuste', best ? best.name + ' (AIC ' + best.aic.toFixed(1) + ')' : 'Ninguna candidata se ajusta']);
    rows.push(['Candidatas', r.candidates.filter(function (c) { return c.ad; }).length + ' ajustadas, ' +
      r.candidates.filter(function (c) { return c.fits; }).length + ' con p ≥ ' + r.alpha]);
    return rows;
  }

  function neutralRows(rows) {
    rows.push(['Estado', 'Sin calcular']);
    return rows;
  }

  /* --- Variables: cruzado y anidado -------------------------------------- */
  function variableRows(rows, r, c) {
    rows.push(['Especificación', textOr(c.spec)]);
    rows.push(['Multiplicador', textOr(c.multiplier) === NO_EVAL ? NO_EVAL : c.multiplier + ' sigma']);
    /* Alfa solo en el cruzado: es el nivel de la prueba F de la interaccion, y
       el anidado no tiene interaccion estimable que probar. Antes se imprimia
       "Alfa: no aplica", que ocupa un renglon para no decir nada. */
    if (c.method === 'cruzado') rows.push(['Alfa', textOr(c.alpha)]);

    if (!r) {
      rows.push(['Modelo', 'Sin calcular']);
      return rows;
    }
    rows.push(['Modelo',
      r.model === 'nested' ? 'Anidado (sin interacción estimable)'
      : r.model === 'with-interaction' ? 'Con interacción'
      : r.model === 'without-interaction' ? 'Sin interacción (agrupada)'
      : NO_EVAL]);
    rows.push(['% Study Variation (GRR)',
      numOr(r.metrics && r.metrics.pctStudyVar, 2, ' %')]);
    /* F-07. Primero el dictamen, que sale de la ESTIMACION PUNTUAL, y despues
       el intervalo, con el nombre de su metodo. El orden importa: un reporte
       que abre con un intervalo invita a decidir con el, y decidir no es lo
       que este intervalo hace. Si no se pudo calcular, las filas desaparecen
       -- no se imprime un intervalo vacio. */
    if (r.assessment && r.assessment.studyVar) {
      rows.push(['Resultado puntual', textOr(r.assessment.studyVar.label)]);
    }
    if (r.interval && r.interval.studyVar && r.interval.studyVar.lo !== null) {
      rows.push(['IC ' + Math.round(100 * r.interval.conf) + ' % en % Study Variation',
        numOr(r.interval.studyVar.lo, 2, ' %') + ' a ' + numOr(r.interval.studyVar.hi, 2, ' %')]);
      /* El metodo, en su propia fila y por su nombre corto. Sale de
         `interval.method`, el mismo dato que lee la pantalla: papel y pantalla
         no pueden nombrar metodos distintos, que fue el fallo que abrio F-07.
         Sin metodo NO se inventa ninguno: la fila desaparece. */
      if (r.interval.method) rows.push(['Método del intervalo', textOr(r.interval.method)]);
      /* La regla de lectura, UNA vez, igual que en pantalla: antes iba pegada
         al metodo ("...No utilizado para el dictamen") y otra vez en la
         advertencia, asi que el papel la decia tres veces. */
      rows.push(['Cómo leerlo',
        'La clasificación utiliza la estimación puntual. El intervalo muestra su incertidumbre.']);
      if (r.intervalCross) rows.push(['Alcance del estudio', textOr(r.intervalCross.label)]);
    }
    rows.push(['% Contribución equivalente',
      numOr(r.metrics && r.metrics.pctContribution, 2, ' %')]);
    rows.push(['Intervalo de % Tolerance',
      'El intervalo de % Study Variation no aplica a este indicador']);
    rows.push(['Categorías distintas', textOr(r.ndcLabel)]);
    rows.push(['Discriminación', textOr(r.discrimination && r.discrimination.label)]);
    if (r.inconclusive) rows.push(['Estado', 'Sin variación: las mediciones son el mismo valor']);
    return rows;
  }

  /* --- Atributos ---------------------------------------------------------
   * Ni %GRR, ni NDC, ni alfa, ni multiplicador, ni especificacion: ninguna de
   * esas cosas existe en un estudio de concordancia. Lo que va en su lugar son
   * las cifras con las que se decide un estudio por atributos. */
  function attributeRows(rows, r) {
    var m = r.meta || {}, k = r.metrics || {};
    rows.push(['Categorías', (m.categories || []).join(', ') || NO_EVAL]);
    rows.push(['Estándar', m.hasStandard
      ? 'si, ' + Object.keys(m.standardOf || {}).length + ' de ' + (m.parts || []).length + ' piezas'
      : 'no capturado']);

    /* La categoria de rechazo solo tiene sentido con dos categorias, y sin
       ella no se publican efectividad, fuga ni falsa alarma (F-04). Si falta,
       se dice "sin elegir" y no "No evaluable": no es que no se pudiera
       calcular, es que nadie la eligio. */
    if (m.hasStandard && (m.categories || []).length === 2) {
      rows.push(['Categoría de rechazo', m.rejectCategory
        ? '"' + m.rejectCategory + '" (conforme: "' + m.acceptCategory + '")'
        : 'sin elegir']);
    }

    if (r.withinAppraiser && r.withinAppraiser.length) {
      rows.push(['Dentro del evaluador (peor)', numOr(k.worstWithin, 2, ' %')]);
    }
    rows.push(['Entre evaluadores', numOr(k.between, 2, ' %')]);
    if (m.hasStandard) rows.push(['Todos contra el estándar', numOr(k.allVsStandard, 2, ' %')]);
    rows.push(['Kappa (' + (k.kappaSource || 'sin fuente') + ')', numOr(k.kappa, 4)]);

    /* Las tres cifras de decision binaria solo si se calcularon. */
    if (r.effectiveness && r.effectiveness.length) {
      /* El peor evaluador de cada cifra, con SU intervalo: el resumen impreso
         no puede afirmar un 0 % de fuga sin decir sobre cuantas decisiones
         se midio. Las tres filas van por evaluador en la Tabla 4. */
      var worstOf = function (campo) {
        var peor = null;
        r.effectiveness.forEach(function (e) {
          if (e[campo] === null || e[campo] === undefined) return;
          if (peor === null || e[campo] > peor[campo]) peor = e;
        });
        return peor;
      };
      var mejorOf = function (campo) {
        var peor = null;
        r.effectiveness.forEach(function (e) {
          if (e[campo] === null || e[campo] === undefined) return;
          if (peor === null || e[campo] < peor[campo]) peor = e;
        });
        return peor;
      };
      var conIC = function (v, e, campo) {
        var base = numOr(v, 2, ' %');
        if (!e || e[campo + 'CiLow'] === null || e[campo + 'CiLow'] === undefined) return base;
        return base + ' (IC ' + numOr(e[campo + 'CiLow'], 2, ' %') +
               ' a ' + numOr(e[campo + 'CiHigh'], 2, ' %') + ')';
      };
      rows.push(['Efectividad (peor)',
        conIC(k.worstEffectiveness, mejorOf('effectiveness'), 'effectiveness')]);
      rows.push(['Error de fuga (peor)',
        conIC(k.worstMiss, worstOf('missRate'), 'missRate')]);
      rows.push(['Falsa alarma (peor)',
        conIC(k.worstFalseAlarm, worstOf('falseAlarmRate'), 'falseAlarmRate')]);
    }
    return rows;
  }

  /* --- Encabezado impreso: solo las condiciones del estudio ----------------
   * Las cifras del resultado ya salen en las tarjetas y en el dictamen, justo
   * debajo; repetirlas en el encabezado hacia que el reporte dijera cada
   * numero dos veces. Se queda lo que describe COMO se hizo el estudio, y
   * el Estado cuando el resultado no existe o caduco (F-05). */
  var META = ['Fecha', 'Estudio', 'Método', 'Especificación', 'Multiplicador', 'Alfa', 'Modelo',
              'Categorías', 'Estándar', 'Categoría de rechazo', 'Carta de control', 'Valor objetivo',
              'Confianza de los intervalos', 'Mejor ajuste', 'Estado'];
  function printRows(result, ctx) {
    return headerRows(result, ctx).filter(function (row) { return META.indexOf(row[0]) >= 0; });
  }

  /* --- Dictamen: una linea con lo que encontro el estudio y con que criterio
   * se juzgo. Solo describe: cifra, banda del criterio de referencia y, en
   * capacidad, cuantas mediciones quedaron fuera de especificacion. Sin
   * recomendaciones. null cuando no hay nada que dictaminar. */
  function two(v) { return Number(v).toFixed(2); }
  function band(t) { return t && t.label ? t.label : null; }

  function verdict(result, ctx) {
    var r = result;
    if (!r || (ctx && ctx.stale)) return null;
    if (r.model === 'capability') return capabilityVerdict(r);
    if (r.model === 'attribute') return attributeVerdict(r);
    if (r.inconclusive) return 'Sin variación: las mediciones son el mismo valor; la repetibilidad no ' +
      'se puede estimar y no se clasifica.';
    var m = r.metrics || {}, a = r.assessment || {};
    if (m.pctStudyVar === null || m.pctStudyVar === undefined) return null;
    var out = 'Gage R&R de ' + two(m.pctStudyVar) + ' % de Study Variation; criterio de referencia AIAG: ' +
      band(a.studyVar) + '.';
    if (m.pctTolerance !== null && m.pctTolerance !== undefined && a.tolerance) {
      out += ' % Tolerance de ' + two(m.pctTolerance) + ' %: ' +
        band(a.tolerance) + '.';
    }
    if (r.ndc !== null && r.ndc !== undefined) {
      out += ' NDC de ' + r.ndc + (r.ndc >= 5 ? '; el criterio AIAG pide 5 o más y se cumple.' :
        '; el criterio AIAG pide 5 o más.');
    }
    return out;
  }

  function attributeVerdict(r) {
    var k = r.metrics || {}, a = r.assessment || {}, parts = [];
    if (r.effectiveness && r.effectiveness.length && k.worstEffectiveness !== null) {
      parts.push('Efectividad del evaluador más bajo: ' + two(k.worstEffectiveness) + ' %, ' + band(a.effectiveness) + '.');
      parts.push('Fuga más alta: ' + two(k.worstMiss) + ' %, ' + band(a.missRate) +
        '. Falsa alarma más alta: ' + two(k.worstFalseAlarm) + ' %, ' + band(a.falseAlarmRate) + '.');
    } else if (k.between !== null && k.between !== undefined) {
      parts.push('Concordancia entre evaluadores: ' + two(k.between) + ' %, ' + band(a.between) + '.');
    }
    if (k.kappa !== null && k.kappa !== undefined && isFinite(k.kappa)) {
      parts.push('Kappa de ' + Number(k.kappa).toFixed(3) + ', ' + band(a.kappa) + '.');
    }
    return parts.length ? parts.join(' ') : null;
  }

  function capabilityVerdict(r) {
    if (!r.within) return null;
    var cpk = r.within.k, ppk = r.overall.k, n = r.meta.n, obs = r.ppmObserved || {};
    var out = (obs.countBelow || 0) + (obs.countAbove || 0);
    var outText = out === 0 ? 'Ninguna de las ' + n + ' mediciones quedó fuera de especificación.'
      : out + ' de ' + n + ' mediciones quedaron fuera de especificación.';
    var t = r.assessment && r.assessment.cpk, p = r.assessment && r.assessment.ppk;
    if (!t) {
      var why = !r.stable ? 'la carta de control muestra señales de inestabilidad'
        : 'la prueba de Anderson-Darling rechaza la distribución normal (p ' +
          (r.normality.p < 0.001 ? '< 0.001' : '= ' + r.normality.p.toFixed(3)) + ')';
      var nn = r.nonNormal, pct = '';
      if (nn && nn.model) {
        pct = ' Con la distribución ' + nn.name + ', Ppk por percentiles de ' + two(nn.ppk) +
          (nn.assessment ? ', en la banda ' + String(nn.assessment.label).split(' (')[0] : '') + '.';
      } else if (nn) {
        pct = ' Ninguna distribución candidata se ajusta: no hay Ppk por percentiles.';
      }
      return 'Sin clasificación: ' + why + '. Cpk de ' + two(cpk) + ' y Ppk de ' + two(ppk) + ' con la normal.' + pct + ' ' + outText;
    }
    var lim = r.limits || { ok: 1.33, warn: 1 };
    var head = t.level === 'bad'
      ? 'Capacidad de corto plazo por debajo del criterio de referencia: Cpk de ' + two(cpk) +
        ' frente a un mínimo de ' + two(lim.warn) + '.'
      : t.level === 'warn'
      ? 'Capacidad de corto plazo en la banda Condicional del criterio de referencia: Cpk de ' + two(cpk) +
        ', entre ' + two(lim.warn) + ' y menos de ' + two(lim.ok) + '.'
      : 'Capacidad de corto plazo dentro del criterio de referencia: Cpk de ' + two(cpk) +
        ', ' + two(lim.ok) + ' o más.';
    var long = p ? ' A largo plazo, Ppk de ' + two(ppk) + ', en la banda ' +
      String(p.label).split(' (')[0] + '.' : '';
    return head + ' ' + outText + long;
  }

  global.MSAReport = { headerRows: headerRows, printRows: printRows, verdict: verdict, studyKind: studyKind,
                       STALE_TEXT: STALE_TEXT, NO_EVAL: NO_EVAL,
                       numOr: numOr, textOr: textOr };
})(typeof window !== 'undefined' ? window : globalThis);
