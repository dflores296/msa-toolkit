/* ============================================================================
 * anova-nested.js - Motor de calculo Gage R&R, metodo ANOVA anidado (nested).
 *
 * Para pruebas destructivas: medir la pieza la destruye, asi que NADIE mide
 * dos veces la misma pieza, ni el mismo operador ni otro. Lo que en el motor
 * se llama "pieza" es un LOTE: un grupo de piezas que se suponen identicas
 * (de la misma corrida, o pedazos de una misma muestra). Lo que se llama
 * "replica" es una MUESTRA: otra pieza fisica de ese lote, medida por el
 * mismo operador. Es el "part or batch" de Minitab y los "split specimens"
 * de AIAG MSA 4.ª ed., cap. IV.
 *
 * Por eso las replicas siguen haciendo falta, minimo 2: son la unica fuente
 * de la repetibilidad. Con una muestra por lote, gl_Repetibilidad = 0 y la
 * repetibilidad queda confundida con la diferencia entre lotes. El precio de
 * que las replicas sean piezas distintas: la repetibilidad lleva dentro
 * cualquier diferencia real entre las muestras de un lote. Si el lote no es
 * homogeneo, el sistema de medicion carga con la culpa.
 *
 * Consecuencia del diseno, no del programa: piezas anidadas dentro de operador
 * NO permiten estimar la interaccion operador × pieza. La reproducibilidad
 * sale como efecto de operador y nada mas.
 *
 * Modelo:
 *   SC_Total = SC_Operador + SC_Pieza(Operador) + SC_Repetibilidad
 *   gl_Operador        = o - 1
 *   gl_Pieza(Operador) = o (n - 1)
 *   gl_Repetibilidad   = o n (r - 1)
 * con o operadores, n lotes por operador y r muestras (replicas) por lote.
 *
 * Componentes (cuadrados medios esperados del modelo de efectos aleatorios):
 *   Var_Repetibilidad     = CM_Rep
 *   Var_Pieza             = (CM_Pieza(Op) - CM_Rep) / r
 *   Var_Reproducibilidad  = (CM_Op - CM_Pieza(Op)) / (n r)
 *
 * IDENTIDAD DE LA PIEZA (F-02). En este diseno la identidad estadistica de
 * una pieza es el PAR (operador, pieza), no el nombre suelto: la pieza "1" de
 * "Ana" es "Ana|1" y la pieza "1" de "Beto" es "Beto|1", dos objetos fisicos
 * distintos. Numerar las piezas de cada operador 1..n es la convencion mas
 * natural para una prueba destructiva, y antes esta funcion la rechazaba
 * mandando al metodo cruzado -- el metodo que asume justo lo contrario de lo
 * que ocurrio fisicamente. El nombre local se conserva intacto (meta.parts,
 * design.partsByOperator, las etiquetas de las graficas) y solo la identidad
 * interna se califica (meta.partIds, design.partIds).
 *
 * Que dos operadores usen el mismo numero no demuestra que midieran la misma
 * pieza: no hay dato en un estudio destructivo que pueda demostrarlo. Por eso
 * la coincidencia produce un AVISO, no un error ni un cambio de metodo.
 *
 * Sin dependencias. Sin DOM. Determinista. Reutilizable desde los tests.
 * Reutiliza de anova.js las constantes de carta, la clasificacion AIAG
 * (assess) y la resolucion de tolerancia: no dependen del diseno.
 * Reutiliza de design.js la identidad calificada y los textos de aviso.
 * ==========================================================================*/
(function (global) {
  'use strict';

  var mean = function (a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; };
  var sqrt0 = function (v) { return Math.sqrt(Math.max(0, v)); };
  /* La clave interna de celda la fija design.js, para que la pantalla, el
     motor y las pruebas partan la misma cadena por el mismo sitio. */
  var SEP = global.MSADesign.KEY_SEP;

  /* ------------------------------------------------------------------------
   * validate(rows) - rows: [{operator, part, value}, ...]
   * Devuelve { ok, errors[], warnings[], meta{operators, partsByOperator,
   *            parts, partIds, repeatedLabels, partsPerOperator, replicates, n} }
   *
   * La regla que separa este diseno del cruzado: cada pieza pertenece a UN
   * solo operador. Eso es una propiedad del EXPERIMENTO, y los nombres no la
   * pueden contradecir. Que Ana y Beto etiqueten los suyos "1" no convierte
   * dos objetos rotos en uno: son "Ana|1" y "Beto|1", y asi se agrupan.
   *
   * Antes de F-02 esta funcion rechazaba esa captura y mandaba al metodo
   * cruzado, que asume justo lo contrario de lo que ocurrio fisicamente.
   * Ahora la acepta y avisa, porque el aviso es lo unico que los datos
   * sostienen: no hay forma de saber desde aqui si los nombres coinciden por
   * convencion o porque de verdad se midieron las mismas piezas.
   * ----------------------------------------------------------------------*/
  function validate(rows) {
    var errors = [], warnings = [];
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ok: false, errors: ['No hay datos que analizar.'], warnings: warnings, meta: null };
    }

    /* seenOf va POR OPERADOR, no global: es el cambio de F-02. Un nombre
       repetido dentro del mismo operador si es la misma pieza (son replicas
       de mas); repetido entre operadores, no. */
    var operators = [], partsOf = Object.create(null), seenOf = Object.create(null);
    var cells = Object.create(null);

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], line = i + 1;
      var op = (r.operator === undefined || r.operator === null) ? '' : String(r.operator).trim();
      var pt = (r.part === undefined || r.part === null) ? '' : String(r.part).trim();
      var v = r.value;

      if (!op) errors.push('Fila ' + line + ': falta el operador.');
      if (!pt) errors.push('Fila ' + line + ': falta la pieza.');
      if (v === '' || v === null || v === undefined || !isFinite(Number(v))) {
        errors.push('Fila ' + line + ': la medición "' + v + '" no es un número válido.');
        continue;
      }
      if (!op || !pt) continue;

      if (operators.indexOf(op) < 0) {
        operators.push(op); partsOf[op] = []; seenOf[op] = Object.create(null);
      }
      if (!seenOf[op][pt]) { seenOf[op][pt] = true; partsOf[op].push(pt); }

      var key = op + SEP + pt;
      (cells[key] || (cells[key] = [])).push(Number(v));
    }
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, meta: null };

    var o = operators.length;
    if (o < 2) errors.push('Se requieren al menos 2 operadores para estimar reproducibilidad (hay ' + o + ').');
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, meta: null };

    /* Nombres que se repiten entre operadores. NO es un error: es informacion
       sobre como se va a leer la captura, mas la salida por si la realidad
       fue la otra. Los dos textos viven en design.js, en un solo sitio. */
    var observed = global.MSADesign.observe(operators.map(function (op) { return partsOf[op]; }));
    global.MSADesign.repeatedLabelNotes(observed).forEach(function (w) { warnings.push(w); });
    if (observed.repeatedLabels.length) {
      /* Cuantas piezas hay de verdad, contadas por identidad y no por nombre.
         Se cuenta, no se estima: no todos los nombres repetidos aparecen bajo
         todos los operadores, y decir un numero de mas seria el mismo error
         de leer los nombres como si dijeran algo que no dicen. */
      var totalPieces = 0, distinctLabels = Object.create(null), labelCount = 0;
      operators.forEach(function (op) {
        partsOf[op].forEach(function (pt) {
          totalPieces++;
          if (!distinctLabels[pt]) { distinctLabels[pt] = true; labelCount++; }
        });
      });
      warnings.push('Identificadores de pieza repetidos entre operadores (' +
        observed.repeatedLabels.slice(0, 5).join('; ') +
        (observed.repeatedLabels.length > 5 ? '; ...' : '') + '): el estudio analiza ' +
        totalPieces + ' piezas con ' + labelCount + ' nombres distintos, calificando cada ' +
        'nombre con su operador (por ejemplo "' +
        global.MSADesign.partIdOf(operators[0], observed.repeatedLabels[0]) + '").');
    }

    // Diseno balanceado: mismo numero de piezas por operador y mismas replicas
    // en toda celda. El motor implementa el caso balanceado, como el cruzado.
    var perOp = operators.map(function (op) { return partsOf[op].length; });
    var n = perOp[0];
    if (n < 2) {
      errors.push('Se requieren al menos 2 lotes por operador (hay ' + n + ' en ' + operators[0] + ').');
    }
    var unevenOp = perOp.some(function (c) { return c !== n; });
    if (unevenOp) {
      errors.push('Diseño desbalanceado: el número de lotes por operador varía entre ' +
        Math.min.apply(null, perOp) + ' y ' + Math.max.apply(null, perOp) +
        '. Este motor implementa ANOVA anidado balanceado; corrige los datos o usa un método REML.');
    }

    var counts = [];
    operators.forEach(function (op) {
      partsOf[op].forEach(function (pt) { counts.push(cells[op + SEP + pt].length); });
    });
    var uniq = counts.filter(function (x, k, s) { return s.indexOf(x) === k; });
    if (!unevenOp && uniq.length > 1) {
      errors.push('Diseño desbalanceado: el número de réplicas (muestras por lote) varía entre ' +
        Math.min.apply(null, counts) + ' y ' + Math.max.apply(null, counts) +
        '. Este motor implementa ANOVA anidado balanceado; corrige los datos o usa un método REML.');
    }
    var rep = counts[0] || 0;
    if (!unevenOp && uniq.length === 1 && rep < 2) {
      errors.push('Se requieren al menos 2 réplicas (muestras) por lote para estimar repetibilidad. ' +
        'En una prueba destructiva la réplica no es volver a medir la misma pieza, sino medir ' +
        'otra pieza del mismo lote: con una sola por lote, el estudio no puede separar la ' +
        'repetibilidad de la diferencia entre lotes.');
    }
    if (errors.length) return { ok: false, errors: errors, warnings: warnings, meta: null };

    /* Avisos de suficiencia, informativos y sin bloquear nada (F-07 retiro el
       piso de 60 mediciones que si bloqueaba el veredicto). Un renglon cada
       uno: dicen algo de ESTOS datos, y por eso van a la vista. Lo que el
       metodo supone siempre, sean cuales sean los datos, va aparte en
       ASSUMPTIONS, plegado: repetirlo en amarillo en cada estudio saturaba
       la pantalla y escondia los avisos que si cambian. */
    if (!global.MSAAnova.CONTROL_CONSTANTS[rep]) {
      warnings.push('Sin constantes para ' + rep + ' muestras por lote (la tabla cubre 2 a 25): ' +
        'no se dibujan las cartas R y X-barra.');
    }
    var N = o * n * rep;
    if (N < 40) {
      warnings.push('Solo ' + N + ' mediciones: con menos de 40 el %GRR es muy impreciso.');
    }
    if (n < 10) {
      warnings.push('Solo ' + n + ' lotes por operador: la variación entre lotes sale imprecisa ' +
        '(conviene 10).');
    }
    if (o < 3) {
      warnings.push('Solo ' + o + ' operadores: la reproducibilidad sale imprecisa (conviene 3).');
    }
    if (rep < 3) {
      warnings.push('Solo ' + rep + ' muestras por lote: la repetibilidad sale imprecisa (conviene 3).');
    }

    /* Dos listas planas, y la distincion importa (punto 2 de F-02):
       `parts`   son los nombres TAL CUAL se capturaron. Es lo que se muestra
                 en tablas, graficas, exportaciones y reportes, y puede traer
                 repetidos entre operadores sin que eso signifique nada.
       `partIds` son las identidades estadisticas ("Ana|1"), siempre unicas.
                 Es lo que hay que usar para contar o cruzar piezas. */
    var flat = [], ids = [];
    operators.forEach(function (op) {
      partsOf[op].forEach(function (pt) {
        flat.push(pt);
        ids.push(global.MSADesign.partIdOf(op, pt));
      });
    });

    return {
      ok: true, errors: [], warnings: warnings,
      meta: {
        operators: operators,
        partsByOperator: operators.map(function (op) { return partsOf[op].slice(); }),
        parts: flat,
        partIds: ids,
        repeatedLabels: observed.repeatedLabels.slice(),
        partsPerOperator: n,
        replicates: rep,
        n: N
      }
    };
  }

  /* Lo que el anidado supone SIEMPRE y ningun dato de esta pagina puede
     comprobar. No son avisos sobre un estudio en particular: son la letra
     chica del metodo. Se publican aparte (result.assumptions) para que la
     pantalla los muestre plegados, debajo de los avisos que si dependen de
     los datos. Cada uno dice que se supone y a donde va a dar el error si el
     supuesto falla: en los cuatro casos, el sistema de medicion carga con la
     culpa o sale mejor de lo que es. */
  var ASSUMPTIONS = [
    'Cada lote es homogéneo: si sus muestras no son iguales, esa diferencia cuenta como repetibilidad.',
    'Los lotes se repartieron al azar entre operadores: si no, la diferencia entre lotes cuenta ' +
      'como reproducibilidad.',
    'Los lotes cubren el rango del proceso: si no, el % Study Variation sale optimista.',
    'No se separa la interacción operador × pieza: nadie mide el mismo lote. Si cada lote alcanza ' +
      'para todos los operadores, usa el cruzado con el lote como pieza.'
  ];

  /* ------------------------------------------------------------------------
   * compute(rows, options)
   * options: las mismas de anova.js que aplican a este diseno -
   *   studyVarMultiplier, lsl, usl, tolerance, processMean, historicalSigma.
   * No hay alpha ni interaction ni fDenominator: sin interaccion estimable no
   * hay nada que probar ni que agrupar, y los denominadores de las dos F del
   * modelo anidado los fija el modelo (CM_Pieza(Op) para operador, CM_Rep para
   * pieza dentro de operador).
   * ----------------------------------------------------------------------*/
  function compute(rows, options) {
    options = options || {};
    var val = validate(rows);
    if (!val.ok) { var err = new Error(val.errors[0]); err.details = val.errors; throw err; }

    var operators = val.meta.operators, partsByOp = val.meta.partsByOperator;
    var o = operators.length, n = val.meta.partsPerOperator, r = val.meta.replicates;
    var N = o * n * r;
    var k = options.studyVarMultiplier || 6;

    // --- Celdas y medias. Sin redondeo intermedio, igual que en el cruzado. ---
    var cell = Object.create(null), all = [];
    rows.forEach(function (row) {
      var key = String(row.operator).trim() + SEP + String(row.part).trim();
      (cell[key] || (cell[key] = [])).push(Number(row.value));
      all.push(Number(row.value));
    });

    var grand = mean(all);
    var opMean = {}, cellMean = {}, cellRange = {};
    operators.forEach(function (op, oi) {
      var acc = [];
      partsByOp[oi].forEach(function (pt) {
        var key = op + SEP + pt, v = cell[key];
        acc = acc.concat(v);
        cellMean[key] = mean(v);
        cellRange[key] = Math.max.apply(null, v) - Math.min.apply(null, v);
      });
      opMean[op] = mean(acc);
    });

    // --- Sumas de cuadrados ---
    var SS_op = 0, SS_partop = 0, SS_rep = 0, SS_total = 0;
    operators.forEach(function (op) { SS_op += Math.pow(opMean[op] - grand, 2); });
    SS_op *= n * r;
    operators.forEach(function (op, oi) {
      partsByOp[oi].forEach(function (pt) {
        SS_partop += Math.pow(cellMean[op + SEP + pt] - opMean[op], 2);
      });
    });
    SS_partop *= r;
    operators.forEach(function (op, oi) {
      partsByOp[oi].forEach(function (pt) {
        var key = op + SEP + pt;
        cell[key].forEach(function (x) { SS_rep += Math.pow(x - cellMean[key], 2); });
      });
    });
    all.forEach(function (x) { SS_total += Math.pow(x - grand, 2); });

    // Comprobacion de la identidad del ANOVA anidado.
    var decomposition = SS_op + SS_partop + SS_rep;
    var decompositionError = Math.abs(decomposition - SS_total) / Math.max(SS_total, 1e-300);

    var df_op = o - 1, df_partop = o * (n - 1), df_rep = o * n * (r - 1);
    var MS_op = SS_op / df_op, MS_partop = SS_partop / df_partop, MS_rep = SS_rep / df_rep;

    function mkRow(source, df, ss, ms, f, d1, d2) {
      return {
        source: source, df: df, ss: ss, ms: ms,
        f: (f === null || !isFinite(f)) ? null : f,
        p: (f === null || !isFinite(f)) ? null : global.MSAStats.fSurvival(f, d1, d2)
      };
    }

    /* Los denominadores de F los fija el modelo anidado: el operador se prueba
       contra la pieza dentro de operador (es el estrato que lo contiene), y la
       pieza dentro de operador contra la repetibilidad. */
    var F_op = MS_partop > 0 ? MS_op / MS_partop : Infinity;
    var F_partop = MS_rep > 0 ? MS_partop / MS_rep : Infinity;

    var table = [
      mkRow('Operador',         df_op,     SS_op,     MS_op,     F_op,     df_op,     df_partop),
      mkRow('Pieza (Operador)', df_partop, SS_partop, MS_partop, F_partop, df_partop, df_rep),
      mkRow('Repetibilidad',    df_rep,    SS_rep,    MS_rep,    null, null, null),
      mkRow('Total',            N - 1,     SS_total,  null,      null, null, null)
    ];

    // --- Componentes de varianza a partir de los cuadrados medios esperados ---
    var raw = {
      op:   (MS_op - MS_partop) / (n * r),
      part: (MS_partop - MS_rep) / r,
      rep:  MS_rep
    };
    var negatives = [];
    if (raw.op < 0) negatives.push('Reproducibilidad (Operador)');
    if (raw.part < 0) negatives.push('Pieza a pieza');

    var V_op = Math.max(0, raw.op);
    var V_part = Math.max(0, raw.part);
    var V_rep = raw.rep;
    var V_repro = V_op;                       // sin interaccion estimable
    var V_grr = V_rep + V_repro;
    var V_total = V_grr + V_part;

    var tol = global.MSAAnova.resolveTolerance(options, grand);
    var histSigma = (options.historicalSigma !== undefined && options.historicalSigma !== null &&
                     options.historicalSigma !== '' && Number(options.historicalSigma) > 0)
                    ? Number(options.historicalSigma) : null;

    var sdTotal = sqrt0(V_total);
    var components = [
      { source: 'Total Gage R&R',   key: 'grr',   variance: V_grr,   indent: 0 },
      { source: 'Repetibilidad',    key: 'rep',   variance: V_rep,   indent: 1 },
      { source: 'Reproducibilidad', key: 'repro', variance: V_repro, indent: 1 },
      { source: 'Operador',         key: 'op',    variance: V_op,    indent: 2 },
      { source: 'Pieza a pieza',    key: 'part',  variance: V_part,  indent: 0 },
      { source: 'Variación total',  key: 'total', variance: V_total, indent: 0 }
    ];

    components.forEach(function (c) {
      c.pctContribution = V_total > 0 ? c.variance / V_total : 0;
      c.stdDev = sqrt0(c.variance);
      c.studyVar = k * c.stdDev;
      c.pctStudyVar = sdTotal > 0 ? c.stdDev / sdTotal : 0;
      c.pctTolerance = tol ? (c.studyVar * (tol.oneSided ? 0.5 : 1)) / tol.width : null;
      c.pctProcess = histSigma ? c.stdDev / histSigma : null;
    });

    var sdGrr = sqrt0(V_grr);   // sdPart ya solo lo usa ndcOf, por dentro
    /* NDC y discriminacion salen de las mismas funciones que el cruzado: las
       celdas del anidado son operador x SU pieza, pero la pregunta es la
       misma, y dos copias acabarian clasificando distinto el mismo equipo. */
    var ndcInfo = global.MSAAnova.ndcOf(V_part, V_grr, V_total);
    var ndcRaw = ndcInfo.raw, ndc = ndcInfo.ndc, ndcLabel = ndcInfo.label;

    var cellList = [];
    operators.forEach(function (op, oi) {
      partsByOp[oi].forEach(function (pt) { cellList.push(cell[op + SEP + pt]); });
    });
    var disc = global.MSAAnova.discrimination(cellList, all, V_grr, V_total, tol, k);

    var pctSV = sdTotal > 0 ? 100 * sdGrr / sdTotal : 0;
    var pctPT = tol ? 100 * (k * sdGrr * (tol.oneSided ? 0.5 : 1)) / tol.width : null;
    var pctContrib = 100 * (V_total > 0 ? V_grr / V_total : 0);
    var icc = V_total > 0 ? V_part / V_total : 0;

    var result = {
      method: 'anidado',
      design: {
        operators: operators,
        /* parts    = etiquetas capturadas (se muestran; pueden repetirse).
           partIds  = identidades estadisticas "operador|pieza" (unicas). */
        parts: val.meta.parts,
        partIds: val.meta.partIds,
        repeatedPartLabels: val.meta.repeatedLabels,
        partsByOperator: partsByOp,
        partsPerOperator: n, replicates: r, n: N, grandMean: grand
      },
      model: 'nested',
      modelReason: 'Diseño anidado: cada lote pertenece a un solo operador, así que la ' +
        'interacción operador × pieza no es estimable y la reproducibilidad es el efecto de ' +
        'operador. Pieza(Operador) es el lote dentro del operador. La F del operador usa ' +
        'CM Pieza(Operador) como denominador; la de Pieza(Operador) usa CM Repetibilidad.',
      anova: table,
      anovaFull: {
        rows: [
          { source: 'Operador',         df: df_op,     ss: SS_op,     ms: MS_op },
          { source: 'Pieza (Operador)', df: df_partop, ss: SS_partop, ms: MS_partop },
          { source: 'Repetibilidad',    df: df_rep,    ss: SS_rep,    ms: MS_rep },
          { source: 'Total',            df: N - 1,     ss: SS_total,  ms: null }
        ],
        decompositionError: decompositionError,
        identity: 'SC_Total = SC_Operador + SC_Pieza(Operador) + SC_Repetibilidad'
      },
      components: components,
      variance: { part: V_part, operator: V_op, interaction: 0, repeatability: V_rep,
                  reproducibility: V_repro, grr: V_grr, total: V_total },
      studyVarMultiplier: k,
      tolerance: tol ? tol.width : null,
      toleranceInfo: tol,
      historicalSigma: histSigma,
      ndc: ndc, ndcRaw: ndcRaw, ndcLabel: ndcLabel,
      discrimination: disc,
      inconclusive: disc.inconclusive,
      icc: icc,
      metrics: { pctStudyVar: pctSV, pctTolerance: pctPT, pctContribution: pctContrib },
      assessment: disc.inconclusive
        ? { studyVar: null, tolerance: null, contribution: null, ndc: null, emp: null }
        : global.MSAAnova.assess(pctSV, pctPT, pctContrib, ndc, icc),
      charts: buildChartData(operators, partsByOp, cell, cellMean, cellRange, r),
      /* Residuos contra el promedio del lote (la celda operador + lote): es el
         unico modelo del anidado. Fase 1: diagnostico, no dictamen. */
      residuals: {
        items: rows.map(function (row, i) {
          var op = String(row.operator).trim(), pt = String(row.part).trim(), y = Number(row.value);
          var fitted = cellMean[op + SEP + pt];
          return { operator: op, part: pt, row: i, value: y, fitted: fitted, residual: y - fitted };
        }),
        df: df_rep,
        model: 'celda',
        replicates: r
      },
      warnings: val.warnings.slice(),
      assumptions: ASSUMPTIONS.slice(),
      negativeComponents: negatives
    };

    global.MSAAnova.discriminationWarnings(disc).forEach(function (w) { result.warnings.push(w); });

    if (negatives.length) {
      result.warnings.push(negatives.join(' y ') + ': componente de varianza negativo, se tomó como 0. ' +
        'Ese efecto no se distingue del ruido.');
    }
    if (decompositionError > 1e-9) {
      result.warnings.push('La descomposición de sumas de cuadrados no cierra (error relativo ' +
        decompositionError.toExponential(2) + '). Revisa los datos capturados.');
    }
    if (ndc !== null && ndc < 5) {
      result.warnings.push('NDC = ' + ndc + ' (menor que 5): el sistema no separa bien los lotes.');
    }
    if (tol === null) {
      result.warnings.push('Sin LSL/USL ni tolerancia: no se calcula el % Tolerance.');
    } else if (tol.oneSided) {
      result.warnings.push('Especificación unilateral (' + tol.mode.replace('unilateral-', '') +
        '): el % Tolerance compara media dispersión (' + (k / 2) + ' sigma) contra ' +
        tol.label + ' = ' + tol.width.toPrecision(6) + '. Si usas otra convención, captura la ' +
        'tolerancia directa.');
      if (tol.centerFromStudy) {
        result.warnings.push('Centro del proceso tomado de la media del estudio (' +
          grand.toPrecision(6) + '), que depende de las piezas elegidas. Captura la media ' +
          'histórica para un % Tolerance más estable.');
      }
    }
    return result;
  }

  /* --- Series para las graficas del anidado ---------------------------------
   * Se van la de interaccion y las que agrupan por pieza compartida: aqui
   * ninguna pieza la miden dos operadores, asi que cruzarlas no significa
   * nada. Quedan la carta R, la X-barra (con sus bloques por operador), la
   * caja por operador y los rangos por operador.
   * ------------------------------------------------------------------------*/
  function buildChartData(operators, partsByOp, cell, cellMean, cellRange, r) {
    var labels = [], ranges = [], means = [], partSeq = [], groups = [], at = 0;
    operators.forEach(function (op, oi) {
      var pts = partsByOp[oi];
      groups.push({ label: op, from: at, to: at + pts.length - 1 });
      at += pts.length;
      pts.forEach(function (pt) {
        labels.push(op + ' - ' + pt);
        partSeq.push(pt);
        ranges.push(cellRange[op + SEP + pt]);
        means.push(cellMean[op + SEP + pt]);
      });
    });
    var rBar = mean(ranges), xBar = mean(means);
    var c = global.MSAAnova.CONTROL_CONSTANTS[r] || null;

    return {
      labels: labels,
      partSequence: partSeq,
      operatorGroups: groups,
      allParts: partSeq.slice(),
      rChart: c ? { values: ranges, center: rBar, ucl: c.D4 * rBar, lcl: c.D3 * rBar, available: true }
                : { values: ranges, center: rBar, available: false },
      xbarChart: c ? { values: means, center: xBar, ucl: xBar + c.A2 * rBar, lcl: xBar - c.A2 * rBar, available: true }
                   : { values: means, center: xBar, available: false },
      byOperator: operators.map(function (op, oi) {
        var v = [];
        partsByOp[oi].forEach(function (pt) { v = v.concat(cell[op + SEP + pt]); });
        return { operator: op, values: v, mean: mean(v), box: global.MSAStats.boxStats(v) };
      }),
      rangesByOperator: operators.map(function (op, oi) {
        var v = partsByOp[oi].map(function (pt) { return cellRange[op + SEP + pt]; });
        return { label: op, values: v, mean: mean(v) };
      }),
      constants: c
    };
  }

  global.MSANested = { compute: compute, validate: validate, ASSUMPTIONS: ASSUMPTIONS };
})(typeof window !== 'undefined' ? window : globalThis);
