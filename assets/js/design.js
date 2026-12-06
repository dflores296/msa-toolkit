/* ============================================================================
 * design.js - Que diseno traen unos datos, y a que metodo pertenecen.
 *
 * POR QUE EXISTE ESTE ARCHIVO
 *
 * F-02 de la auditoria. La convencion mas natural para etiquetar una prueba
 * destructiva es numerar las piezas de CADA operador 1..n: Ana rompe sus
 * piezas 1 a 5, Beto rompe las suyas 1 a 5. Son diez objetos fisicos
 * distintos que comparten cinco nombres.
 *
 * La aplicacion leia esos nombres como identidades globales, y de ahi salian
 * tres fallos encadenados:
 *
 *   1. `detectDesign` veia "todos los operadores traen 1..5" y concluia
 *      CRUZADO, asi que la app se cambiaba sola de metodo y afirmaba "todos
 *      los operadores midieron las mismas piezas", que es falso.
 *   2. El validador del anidado rechazaba la captura con un mensaje que
 *      empujaba al metodo equivocado ("usa el metodo Cruzado").
 *   3. El motor cruzado aceptaba la matriz -esta balanceada- y publicaba un
 *      ANOVA con un termino operador × pieza que no existe fisicamente: la
 *      pieza 1 de Ana y la pieza 1 de Beto nunca fueron la misma pieza.
 *
 * LA REGLA
 *
 * En el anidado la identidad estadistica de una pieza es el PAR
 * (operador, pieza), no el nombre suelto: la pieza "1" de "Ana" es "Ana|1".
 * El nombre local se conserva intacto para tablas, graficas, importacion y
 * reportes -- es el que el operador escribio en la etiqueta -- y solo la
 * identidad interna se califica.
 *
 * Y LA REGLA DE ENRUTADO
 *
 * Un nombre repetido es evidencia de nada. Que dos operadores usen "1" no
 * demuestra que midieran la misma pieza, igual que dos piezas llamadas
 * distinto no demuestran ser distintas. Asi que:
 *
 *   - Estando en anidado, NINGUNA coincidencia de nombres saca del anidado.
 *   - Un cambio de metodo solo ocurre si el archivo lo pide EXPLICITAMENTE
 *     (campo `method`, o el `format` del propio archivo), o si quien importa
 *     lo confirma. Lo demas se pregunta, no se afirma.
 *
 * Vive fuera de app.js por la misma razon que report.js (F-03): mientras la
 * decision estuvo pegada al DOM, la unica manera de descubrir que estaba mal
 * era abrir el navegador e importar un archivo.
 *
 * Sin dependencias. Sin DOM. Determinista. Reutilizable desde los tests.
 * ==========================================================================*/
(function (global) {
  'use strict';

  /* Dos separadores a proposito, y no es duplicacion:
     ID_SEP  arma la identidad LEGIBLE que se muestra y se documenta ("Ana|1").
     KEY_SEP arma la clave interna de celda. Es NUL porque no puede
             colisionar: un operador "Ana" con la pieza "1|2" y otro "Ana|1"
             con la pieza "2" darian la misma cadena si la clave usara "|", y
             serian dos celdas distintas fundidas en una. */
  var ID_SEP = '|';
  var KEY_SEP = '\u0000';

  function trim(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }

  /** Identidad estadistica de una pieza dentro del anidado: "Ana|1". */
  function partIdOf(operator, part) { return trim(operator) + ID_SEP + trim(part); }

  /** Clave interna de celda, a prueba de colisiones. No se muestra nunca. */
  function cellKey(operator, part) { return trim(operator) + KEY_SEP + trim(part); }

  /* Los dos textos que la auditoria pide literalmente. Viven aqui, en un solo
     sitio, para que la pantalla y el motor digan lo mismo palabra por palabra. */
  var REPEATED_LABEL_NOTICE =
    'En el método anidado, las piezas con el mismo identificador bajo operadores ' +
    'diferentes se consideran objetos físicos distintos.';
  var CROSSED_HINT =
    'Si son las mismas piezas físicas para todos los operadores, el estudio corresponde al método cruzado.';

  /* ------------------------------------------------------------------------
   * observe(partsByOperator) -> como se reparten los NOMBRES, y nada mas.
   *
   * Devuelve una observacion, no un veredicto. Deliberadamente no se llama
   * `detectDesign`: los nombres no determinan el diseno, y ponerle ese nombre
   * a esta funcion fue justamente lo que llevo a creer que si.
   *
   *   repeatedLabels  nombres que aparecen bajo mas de un operador
   *   allDistinct     ningun nombre se repite entre operadores
   *   allShared       todos los operadores traen exactamente la misma lista
   * ----------------------------------------------------------------------*/
  function observe(partsByOperator) {
    var groups = (partsByOperator || []).map(function (g) { return (g || []).map(trim); });
    var owner = Object.create(null), repeated = [];
    groups.forEach(function (g, oi) {
      var seen = Object.create(null);
      g.forEach(function (pt) {
        if (seen[pt]) return;              // repetido dentro del operador: es la misma celda
        seen[pt] = true;
        if (owner[pt] === undefined) owner[pt] = oi;
        else if (owner[pt] !== oi && repeated.indexOf(pt) < 0) repeated.push(pt);
      });
    });
    var first = groups[0] || [];
    var allShared = groups.length > 1 && groups.every(function (g) {
      return g.length === first.length && g.every(function (pt) { return first.indexOf(pt) >= 0; });
    });
    return {
      operatorCount: groups.length,
      partsByOperator: groups,
      repeatedLabels: repeated,
      allDistinct: repeated.length === 0,
      allShared: allShared
    };
  }

  /** Los mismos datos, pero leidos de filas sueltas (un archivo importado). */
  function observeRows(rows) {
    var ops = [], groups = [], seen = [];
    (rows || []).forEach(function (r) {
      var o = trim(r.operator), pt = trim(r.part);
      var oi = ops.indexOf(o);
      if (oi < 0) { oi = ops.length; ops.push(o); groups.push([]); seen.push(Object.create(null)); }
      if (!seen[oi][pt]) { seen[oi][pt] = true; groups[oi].push(pt); }
    });
    var out = observe(groups);
    out.operators = ops;
    return out;
  }

  /* Los avisos del punto 4 y 5 de la auditoria: se emiten cuando hay nombres
     repetidos entre operadores y el metodo activo es el anidado. No afirman
     que las piezas sean las mismas ni que sean distintas: dicen como las va a
     tratar el modelo, y cual es el metodo si la realidad fue la otra. */
  function repeatedLabelNotes(observed) {
    if (!observed || observed.allDistinct) return [];
    return [REPEATED_LABEL_NOTICE, CROSSED_HINT];
  }

  /* ------------------------------------------------------------------------
   * looksCoded(rows) - ¿son estos datos COMPATIBLES con una codificacion
   * categorica? (F-06)
   *
   * LO QUE ESTA FUNCION DETECTA, Y LO QUE NO
   *
   * Detecta: datos numericos con pocos valores distintos y todos enteros.
   * NO detecta -- ni puede -- que sean atributos. "3 valores enteros" no es
   * evidencia de que un pasa/no pasa este codificado; es evidencia de que la
   * captura ADMITE esa lectura. La diferencia importa porque el mismo patrón
   * lo produce, con toda legitimidad:
   *
   *   - un pasa/no pasa codificado 1/0, que es el caso que motivo F-06;
   *   - una medicion real de escala corta y unidad entera (un contador de
   *     defectos, un durometro que reporta 10, 11 y 12, una cota en micras
   *     leida en pasos de 1);
   *   - un instrumento con resolucion gruesa frente a la variacion de las
   *     piezas, que es el caso de F-01;
   *   - un estudio real cuyas piezas resultaron casi identicas.
   *
   * Ninguna estadistica de los valores separa esos casos, porque la diferencia
   * no esta en los numeros: esta en que MIDE el instrumento, y eso solo lo
   * sabe quien hizo el estudio. Por eso la funcion devuelve una DESCRIPCION
   * (cuantos niveles, cuales) y nunca un veredicto, y por eso quien la usa
   * pregunta en vez de decidir. Un cambio de metodo que altera el modelo
   * estadistico nunca deberia ser silencioso, en ninguna de las dos
   * direcciones.
   *
   * Por que el umbral es "pocos niveles y enteros" y no otra cosa: es la
   * condicion NECESARIA de una codificacion categorica -- toda codificacion la
   * cumple -- lo bastante estrecha para no disparar sobre una medicion
   * continua, que practicamente nunca da tres valores exactos en 90 lecturas.
   * Es un filtro de sensibilidad alta y especificidad baja a proposito: se
   * prefiere preguntar de mas a analizar de mas en silencio.
   * ----------------------------------------------------------------------*/
  var CODED_MAX_LEVELS = 3;          // pasa/no pasa, o pasa/dudoso/no pasa

  function looksCoded(rows) {
    var seen = Object.create(null), levels = 0, n = 0;
    for (var i = 0; i < (rows || []).length; i++) {
      var raw = trim(rows[i] && rows[i].value);
      if (!raw) continue;
      var v = Number(raw.replace(',', '.'));
      if (!isFinite(v)) return null;                 // hay texto: no es este caso
      n++;
      if (v !== Math.round(v)) return null;          // un decimal descarta la codificacion
      if (!seen[v]) { seen[v] = true; levels++; }
      if (levels > CODED_MAX_LEVELS) return null;    // demasiados niveles: es una medicion
    }
    if (n === 0 || levels < 2) return null;          // sin datos, o una sola constante
    return { levels: levels, values: Object.keys(seen).map(Number).sort(function (a, b) {
      return a - b; }), n: n };
  }

  /* Firma de la sospecha. Sirve para recordar la respuesta del usuario: si
     vuelve a calcular los MISMOS datos no se le repite la pregunta ni el
     aviso, y si los datos cambian, se vuelve a preguntar. */
  function codedSignature(coded) {
    return coded ? coded.levels + ':' + coded.values.join(',') : '';
  }

  /** La pregunta que F-06 pide hacer, con las cifras del propio archivo. */
  function codedQuestion(coded, target) {
    return 'El archivo trae ' + coded.n + ' mediciones y solo ' + coded.levels +
      ' valores distintos, todos enteros (' + coded.values.join(', ') + ').\n\n' +
      'Eso es COMPATIBLE con un pasa / no pasa capturado como número. Analizado como ' +
      'variables, se descompondría la varianza de una variable categórica y saldría un %GRR ' +
      'que parece razonable y no significa nada.\n\n' +
      'Pero el mismo patrón lo da una medición real de escala corta y unidad entera. Los datos ' +
      'no distinguen los dos casos: solo lo sabe quien hizo el estudio.\n\n' +
      (target === 'atributos'
        ? '¿Cambiar al método de atributos (concordancia)?'
        : '¿Son mediciones reales? Pulsa Aceptar para analizarlas como variables.');
  }

  /* ------------------------------------------------------------------------
   * methodOfPayload(payload) - el metodo que el ARCHIVO declara, o null.
   *
   * Un archivo exportado por esta pagina declara su metodo dos veces: en
   * `method` y en el `format`. Se lee para que reimportar un estudio anidado
   * lo devuelva anidado, sin depender de como se repartan los nombres de las
   * piezas. Es la unica via por la que un archivo puede cambiar el metodo
   * activo sin preguntar: lo esta diciendo, no se esta adivinando.
   * ----------------------------------------------------------------------*/
  var FORMAT_METHOD = [
    { re: /nested|anidad/i,     method: 'anidado' },
    { re: /attribute|atribut/i, method: 'atributos' },
    { re: /crossed|cruzad/i,    method: 'cruzado' },
    { re: /capab|capacid/i,     method: 'capacidad' },
    { re: /distrib/i,           method: 'distribucion' }
  ];
  var METHODS = ['cruzado', 'anidado', 'atributos', 'capacidad', 'distribucion'];

  function methodOfPayload(payload) {
    if (!payload) return null;
    var declared = trim(payload.method) || (payload.config ? trim(payload.config.method) : '');
    if (METHODS.indexOf(declared) >= 0) return declared;
    var fmt = trim(payload.format);
    for (var i = 0; i < FORMAT_METHOD.length; i++) {
      if (FORMAT_METHOD[i].re.test(fmt)) return FORMAT_METHOD[i].method;
    }
    return null;
  }

  /* ------------------------------------------------------------------------
   * route(ctx) - a que metodo va este archivo.
   *
   * ctx: { activeMethod, explicitMethod, observed, categorical, isAvailable }
   * -> { method, changed, explicit, notes[], question|null, proposal|null }
   *
   *   method    el metodo con el que hay que cargar YA (sin preguntar)
   *   proposal  un metodo distinto que los datos sugieren y que NO se aplica
   *             solo: `question` es lo que hay que preguntarle a la persona,
   *             y si dice que si, quien llama aplica `proposal`.
   *
   * El tipo de dato (numeros contra categorias) sigue mandando sin preguntar:
   * ahi no hay ambiguedad que consultar, un archivo de categorias no se puede
   * analizar con un ANOVA de variables de ninguna manera.
   * ----------------------------------------------------------------------*/
  function route(ctx) {
    ctx = ctx || {};
    var active = ctx.activeMethod, observed = ctx.observed || observe([]);
    var available = ctx.isAvailable || function () { return true; };
    var notes = [], out = { method: active, changed: false, explicit: false,
                            notes: notes, question: null, proposal: null };

    function go(m, why) {
      if (m !== active && available(m)) { out.method = m; out.changed = true; if (why) notes.push(why); }
    }

    // 1. El tipo de dato manda, como antes: no es una ambiguedad de diseno.
    //    Texto donde deberia haber numeros no se puede analizar con un ANOVA
    //    de variables de ninguna manera, asi que ahi no hay nada que consultar.
    if (ctx.categorical && active !== 'atributos') {
      go('atributos', 'El archivo trae clasificaciones y no mediciones numéricas, así que se cambió ' +
                      'al método de atributos.');
      return out;
    }

    /* F-06. Numeros, si -- pero puede que sean categorias codificadas. Aqui
       SI hay ambiguedad, y la regla de F-02 aplica igual: un cambio de metodo
       que altera el modelo estadistico nunca deberia ser silencioso. */
    var coded = ctx.coded || null;
    if (!ctx.categorical && active === 'atributos' && !ctx.explicitMethod) {
      if (coded) {
        /* Estando en atributos, un archivo codificado 0/1 es exactamente lo
           que se espera del metodo activo. Sacar de ahi era el defecto. */
        out.notes.push('El archivo trae números, pero solo ' + coded.levels +
          ' valores distintos y todos enteros (' + coded.values.join(', ') + '): tiene la forma de ' +
          'un pasa / no pasa codificado, así que se conservó el método de atributos. Si son mediciones ' +
          'reales, el método se cambia desde el selector.');
        return out;
      }
      go('cruzado', 'El archivo trae mediciones numéricas, así que se salió del método de atributos.');
      active = out.method;
    }

    /* Estando en variables, un archivo codificado no cambia nada solo: se
       pregunta, con las cifras del propio archivo delante. Aceptar lleva a
       atributos; cancelar analiza como variables, que es lo que se pidio, y
       queda dicho en los avisos. */
    if (coded && !ctx.explicitMethod && (active === 'cruzado' || active === 'anidado') &&
        available('atributos')) {
      out.proposal = 'atributos';
      out.coded = coded;                    // quien llama lo necesita para recordar la respuesta
      out.question = codedQuestion(coded, 'atributos');
      out.codedNote = 'El archivo trae solo ' + coded.levels + ' valores distintos, todos enteros (' +
        coded.values.join(', ') + '), que es compatible con una codificación categórica. ' +
        'Confirmaste que son mediciones reales, así que se analizan como variables y no se ' +
        'vuelve a preguntar por estos datos.';
    }

    // 2. Lo que el archivo DECLARA. Un cambio pedido por el archivo no es
    //    silencioso: se aplica y se dice de donde salio.
    var declared = ctx.explicitMethod;
    if (declared && available(declared)) {
      out.explicit = true;
      go(declared, 'El archivo declara el método ' + declared + ', así que se cambió a ese método. ' +
                   'El diseño no se dedujo de los nombres de las piezas.');
      if (declared === 'anidado') repeatedLabelNotes(observed).forEach(function (n) { notes.push(n); });
      return out;
    }

    // 3. Sin declaracion. Aqui es donde el codigo viejo adivinaba.
    if (active === 'anidado') {
      /* REGLA F-02: estando en anidado, ninguna coincidencia de nombres saca
         del anidado. Que Ana y Beto usen "1" no demuestra que rompieran la
         misma pieza; demostrarlo es imposible desde los datos. */
      repeatedLabelNotes(observed).forEach(function (n) { notes.push(n); });
      return out;
    }

    if (active === 'cruzado' && observed.operatorCount > 1 && observed.allDistinct &&
        available('anidado')) {
      /* Ninguna pieza aparece bajo dos operadores. Puede ser un anidado, o un
         cruzado al que le faltan filas, y los datos no distinguen los dos
         casos. Antes se cambiaba solo; ahora se pregunta. */
      out.proposal = 'anidado';
      out.question = 'El archivo trae ' + observed.operatorCount + ' operadores y ninguna pieza ' +
        'aparece bajo más de uno.\n\n' +
        'Eso es lo que se espera de un estudio ANIDADO (destructivo: cada operador mide SUS ' +
        'propias piezas). Pero también puede ser un estudio cruzado al que le faltan filas, y ' +
        'los datos no distinguen los dos casos.\n\n' +
        '¿Cambiar al método anidado?';
    }
    return out;
  }

  global.MSADesign = {
    ID_SEP: ID_SEP, KEY_SEP: KEY_SEP,
    partIdOf: partIdOf, cellKey: cellKey,
    observe: observe, observeRows: observeRows,
    looksCoded: looksCoded, codedQuestion: codedQuestion, codedSignature: codedSignature,
    CODED_MAX_LEVELS: CODED_MAX_LEVELS,
    repeatedLabelNotes: repeatedLabelNotes,
    methodOfPayload: methodOfPayload,
    route: route,
    REPEATED_LABEL_NOTICE: REPEATED_LABEL_NOTICE,
    CROSSED_HINT: CROSSED_HINT
  };
})(typeof window !== 'undefined' ? window : globalThis);
