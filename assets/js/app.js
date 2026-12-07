/* ============================================================================
 * app.js - Interfaz: configuracion -> captura -> validacion -> resultados.
 * Replica el flujo del libro de Excel, sin sus errores.
 * ==========================================================================*/
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  /* parts        - metodo cruzado: la lista de piezas que miden todos.
     partsByOperator - metodo anidado: las piezas propias de cada operador.
     Los dos viven a la vez para no perder la captura al cambiar de metodo. */
  /* `stamp` es la huella de TODO lo que entro en `result`: las celdas, el
     estandar, el metodo y los campos de opciones. Se compara con la huella de
     lo que hay ahora en pantalla para saber si el resultado sigue siendo de
     estos datos (F-05). null = no hay resultado del que dudar. */
  /* `codedOk` guarda la firma de unos datos que el usuario YA confirmo como
     mediciones reales (F-06). Sin esto, quien tiene un durometro que reporta
     10, 11 y 12 recibiria el mismo aviso en cada calculo, para siempre; y un
     aviso que no se puede resolver deja de leerse, incluido el dia que si
     importa. Se guarda la FIRMA de los datos, no un "ya avise": si los datos
     cambian, se vuelve a preguntar. */
  var state = { method: 'cruzado', operators: [], parts: [], partsByOperator: [],
                replicates: 2, result: null, stamp: null, standard: {}, codedOk: '' };

  /* ------------------------------------------------------------------ *
   * Tema claro / oscuro - manual, se recuerda en localStorage.
   * ------------------------------------------------------------------ */
  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') || 'light';
  }

  function applyTheme(theme, remember) {
    document.documentElement.setAttribute('data-theme', theme);
    if (remember !== false) { try { localStorage.setItem('msa-theme', theme); } catch (e) {} }
    [].slice.call(document.querySelectorAll('.theme-opt')).forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.themeChoice === theme);
    });
    if (state.result) MSACharts.render(state.result);
  }

  function initTheme() {
    applyTheme(currentTheme());
    [].slice.call(document.querySelectorAll('.theme-opt')).forEach(function (btn) {
      btn.addEventListener('click', function () { applyTheme(btn.dataset.themeChoice); });
    });
  }

  /* --- Altura real de la barra superior, publicada como --header-h ---------
   *
   * Las dos columnas del banco de trabajo se limitan a "lo que queda de
   * pantalla debajo de la barra" para tener cada una su propio scroll (ver
   * .col-capture y .results-panel en style.css). Ese "lo que queda" no se
   * puede escribir como un numero fijo: la barra envuelve a dos lineas en
   * ventanas angostas, y ademas crece cuando se llenan el nombre del estudio
   * y el conteo de mediciones. Un calc(100vh - 57px) a ojo deja las columnas
   * largas de mas -- y devuelve el scroll de pagina que esto viene a quitar --
   * en cuanto la barra mide otra cosa.
   *
   * Se mide con ResizeObserver y no en el evento resize de la ventana porque
   * la barra tambien cambia de alto SIN que la ventana cambie de tamano: al
   * publicar el nombre del estudio, al cambiar de metodo, al capturar. El
   * evento resize no se entera de ninguna de esas tres.
   * ------------------------------------------------------------------- */
  function trackHeaderHeight() {
    var bar = document.querySelector('header.toolbar');
    if (!bar) return;
    function publish() {
      document.documentElement.style.setProperty('--header-h', bar.offsetHeight + 'px');
    }
    publish();
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(publish).observe(bar);
    } else {
      // Sin ResizeObserver se pierde el caso "la barra crecio sola", pero al
      // menos la ventana sigue cubierta; el valor por omision del calc evita
      // que la ausencia de la variable rompa el layout.
      window.addEventListener('resize', publish);
    }
  }

  /* ------------------------------------------------------------------ *
   * Metodo del estudio
   * Existen el Gage R&R cruzado y el anidado (pruebas destructivas); el de
   * atributos aparece en la barra deshabilitado, para que se vea que viene.
   * Cada metodo lleva su propia direccion (#cruzado), asi el enlace abre el
   * metodo correcto y recargar no lo pierde.
   *
   * Los dos metodos comparten la pantalla entera: mismos pasos, mismas
   * tarjetas, mismas pestanas. Lo que cambia se marca en el HTML con
   * data-methods="..." y se muestra u oculta aqui. Un metodo nuevo no inventa
   * lenguaje visual (docs/estandar-de-diseno.md).
   * ------------------------------------------------------------------ */
  /* IDIOMA. La interfaz esta en espanol; los NOMBRES DE ESTUDIO no, porque en
     una planta se conocen por su nombre en ingles: nadie pide un "ANOVA
     anidado", pide un Gage R&R nested. Lo mismo que ya se hacia con las
     metricas (% Study Variation, % Tolerance, NDC, ICC), que se dejan como las
     imprime Minitab para que un reporte se pueda contrastar renglon por
     renglon. El selector si va en espanol: ahi se esta eligiendo, no citando.

       Selector (espanol)   Badge del estudio (ingles)
       Cruzado              Gage R&R . Crossed ANOVA
       Anidado              Gage R&R . Nested ANOVA
       Atributos            Attribute Agreement Analysis           */
  var METHODS = [
    { id: 'cruzado', badge: 'Gage R&R \u00b7 Crossed ANOVA', available: true,
      engine: function () { return MSAAnova; },
      partsLabel: 'Piezas', partNamesLabel: 'Nombres de las piezas',
      countLabel: 'piezas', partWord: 'Pieza',
      repsLabel: 'Réplicas', repWord: 'Réplica', repCountLabel: 'réplicas',
      help: 'Gage R&R por ANOVA cruzado: cada operador mide las mismas piezas varias veces.' },
    { id: 'anidado', badge: 'Gage R&R \u00b7 Nested ANOVA', available: true,
      engine: function () { return MSANested; },
      /* Las palabras del anidado son otras porque las cosas son otras. En una
         prueba destructiva nadie mide dos veces la misma pieza: el renglon es
         un LOTE (piezas que se suponen identicas) y cada columna es una
         MUESTRA, otra pieza fisica de ese lote. Es lo que Minitab llama
         "part or batch" y AIAG "split specimens". Decir "Pieza" y "Replica"
         aqui invitaba a lo imposible: volver a medir lo que ya se rompio.
         Por dentro el motor sigue llamandolos part / replicate (el ANOVA
         publica "Pieza (Operador)", como el "Part (Operator)" de Minitab),
         y el CSV conserva sus columnas para que lo exportado se reimporte. */
      partsLabel: 'Lotes por operador', partNamesLabel: 'Nombres de los lotes, por operador',
      countLabel: 'lotes por operador', partWord: 'Lote',
      repsLabel: 'Muestras por lote', repWord: 'Muestra', repCountLabel: 'muestras por lote',
      help: 'Gage R&R anidado, para pruebas destructivas: nadie mide dos veces la misma pieza. ' +
            'Cada operador recibe sus propios lotes, y cada muestra es otra pieza del mismo lote, ' +
            'que se supone idéntica a las demás. El lote se identifica por el par operador + lote, ' +
            'así que los números se pueden repetir entre operadores. El diseño no separa la ' +
            'interacción operador × pieza.' },
    { id: 'atributos', badge: 'Attribute Agreement Analysis', available: true,
      engine: function () { return MSAAttribute; },
      partsLabel: 'Piezas', partNamesLabel: 'Nombres de las piezas',
      countLabel: 'piezas', partWord: 'Pieza',
      repsLabel: 'Réplicas', repWord: 'Réplica', repCountLabel: 'réplicas',
      help: 'Acuerdo entre evaluadores para datos de pasa / no pasa. Aquí no hay varianza que ' +
            'descomponer: se mide concordancia (porcentajes y kappa), no dispersión.' },
    /* Capacidad (fase 2). Reusa la rejilla de captura: un solo "operador"
       (el proceso, oculto), cada renglon es un subgrupo en orden de tiempo y
       cada columna una medicion del subgrupo. Con subgrupos de 1 son
       individuales. */
    { id: 'capacidad', badge: 'Process Capability', available: true,
      engine: function () { return MSACapability; },
      partsLabel: 'Subgrupos', partNamesLabel: 'Nombres de los subgrupos, en orden de tiempo',
      countLabel: 'subgrupos', partWord: 'Subgrupo',
      repsLabel: 'Tamaño de subgrupo', repWord: 'Medición', repCountLabel: 'mediciones por subgrupo',
      help: 'Evalúa la estabilidad y la distribución del proceso y calcula los índices de capacidad ' +
            'aplicables (Cp, Cpk, Pp, Ppk).' },
    /* Identificacion de distribucion (Minitab: Individual Distribution
       Identification): una columna de mediciones, sin especificacion. Por
       dentro usa la captura de capacidad en una columna con subgrupos de 1. */
    { id: 'distribucion', badge: 'Individual Distribution Identification', available: true,
      engine: function () { return MSADist; },
      partsLabel: 'Mediciones', partNamesLabel: 'Mediciones',
      countLabel: 'mediciones', partWord: 'Medición',
      repsLabel: 'Tamaño de subgrupo', repWord: 'Medición', repCountLabel: 'mediciones',
      help: 'Compara qué distribución describe mejor una columna de mediciones.' }
  ];

  function methodById(id) {
    for (var i = 0; i < METHODS.length; i++) if (METHODS[i].id === id) return METHODS[i];
    return METHODS[0];
  }
  function activeMethod() { return methodById(state.method); }
  function isNested() { return state.method === 'anidado'; }
  function isAttribute() { return state.method === 'atributos'; }
  function isCapability() { return state.method === 'capacidad'; }
  function isDist() { return state.method === 'distribucion'; }
  /* Capacidad y distribucion comparten la captura: una columna, sin
     operadores. Lo que cambia es el calculo y la vista de resultados. */
  function colStudy() { return isCapability() || isDist(); }
  /* Limites de la configuracion por metodo. Capacidad no tiene operadores
     (uno oculto), admite subgrupos de 1 (individuales) y muchos mas
     renglones: 25 subgrupos o 100 individuales son lo usual. */
  function sizeLimits() {
    if (isDist()) return { opMin: 1, opMax: 1, partMin: 8, partMax: 5000, repMin: 1, repMax: 1, partDefault: 100, repDefault: 1 };
    return isCapability()
      ? { opMin: 1, opMax: 1, partMin: 2, partMax: 200, repMin: 1, repMax: 25, partDefault: 25, repDefault: 5 }
      : { opMin: 2, opMax: 20, partMin: 2, partMax: 50, repMin: 2, repMax: 25, partDefault: 10, repDefault: 3 };
  }
  function applySizeLimits(isUserAction) {
    var L = sizeLimits();
    $('numOperators').min = L.opMin; $('numOperators').max = L.opMax;
    $('numParts').min = L.partMin; $('numParts').max = L.partMax;
    $('numReplicates').min = L.repMin; $('numReplicates').max = L.repMax;
    if (colStudy()) $('numOperators').value = 1;
    else if (Number($('numOperators').value) < 2) $('numOperators').value = 3;
    if (isDist()) {
      setSubgroupSize(1); $('numReplicates').value = 1;
      $('capFormat').value = 'column'; syncCapFormat();
    }
    if (isUserAction) {
      $('numParts').value = L.partDefault;
      $('numReplicates').value = L.repDefault;
      if (colStudy()) {
        $('numMeasurements').value = L.partDefault * L.repDefault;
        setSubgroupSize(L.repDefault);
        capDerive(false);
      }
    } else if (colStudy()) {
      /* Al abrir la pagina directo en el metodo: campos visibles con sus
         valores por defecto y los ocultos alineados con ellos. */
      if (!$('numMeasurements').value) {
        $('numMeasurements').value = L.partDefault * L.repDefault;
        setSubgroupSize(L.repDefault);
      }
      capDerive(false);
    }
  }

  /* Un elemento aplica al metodo si su lista lo incluye; sin lista, aplica a
     todos. Lo usan la visibilidad por metodo y el reporte impreso. */
  function appliesToMethod(el, id) {
    var list = el.getAttribute('data-methods');
    return !list || list.split(/[\s,]+/).indexOf(id) >= 0;
  }

  /* Muestra u oculta lo que es propio de un metodo.
     EXCEPCION: los paneles de resultados. Sobre su `hidden` mandan las
     pestanas -solo el panel activo se ve- y si aqui tambien se tocara, los dos
     sistemas se pelearian: al entrar a cruzado esto abriria Componentes y
     ANOVA a la vez, uno debajo del otro, porque los dos "aplican" al metodo.
     El panel de un metodo ajeno no necesita ocultarse aqui: su boton si esta
     oculto, y sin boton no hay manera de abrirlo. */
  function applyMethodVisibility(id) {
    [].slice.call(document.querySelectorAll('[data-methods]')).forEach(function (el) {
      if (el.classList.contains('tab-panel')) return;
      el.hidden = !appliesToMethod(el, id);
    });
  }

  /* Cambiar de metodo NO conserva la captura, y da igual entre cuales dos.
     La rejilla se ve igual (operadores × piezas x replicas), y esa es
     justamente la trampa: el mismo numero en la misma celda significa otra
     cosa en cada metodo. En el cruzado la fila 2 del operador B es LA MISMA
     pieza que midio el operador A; en el anidado es una pieza distinta que
     solo el midio; en atributos ni siquiera es un numero. Conservar el dato
     conserva el valor y cambia lo que dice, que es la peor de las dos
     opciones: el estudio sigue viendose valido y ya no lo es.

     Asi que se borra. Pero nunca en silencio: se pregunta antes, se dice
     cuantos datos se van, y cancelar deja todo exactamente como estaba. */
  function applyMethod(id, isUserAction) {
    var m = methodById(id);
    if (!m.available) m = METHODS[0];
    var changed = state.method !== m.id;

    /* Se pregunta ANTES de tocar nada. Si se cambia primero y se revierte
       despues, la pantalla parpadea entre los dos metodos y el usuario ve un
       cambio que dijo que no queria. */
    if (changed && isUserAction) {
      var n = capturedCount();
      if (n) {
        var BR = String.fromCharCode(10);
        if (!confirm('Si cambias de método, se borrarán ' +
              (n === 1 ? 'el dato capturado.' : 'los ' + n + ' datos capturados.') + BR + BR +
              '¿Cambiar de método?')) {
          /* Si se llego por la direccion (#anidado), la barra ya cambio: hay
             que regresarla, o quedaria diciendo un metodo que no es el activo. */
          if (location.hash !== '#' + state.method) {
            try { history.replaceState(null, '', '#' + state.method); }
            catch (e) { location.hash = state.method; }
          }
          return state.method;
        }
      }
    }

    state.method = m.id;
    document.documentElement.setAttribute('data-method', m.id);
    $('methodBadge').textContent = m.badge;
    applyMethodVisibility(m.id);
    applySizeLimits(changed && isUserAction);
    syncMethodMenu(m);
    $('numPartsLabel').textContent = m.partsLabel;
    $('numReplicatesLabel').textContent = m.repsLabel;
    $('partNamesLabel').textContent = m.partNamesLabel;
    [].slice.call(document.querySelectorAll('.method-opt')).forEach(function (btn) {
      var mm = methodById(btn.dataset.method);
      btn.classList.toggle('active', btn.dataset.method === m.id);
      btn.setAttribute('aria-checked', btn.dataset.method === m.id ? 'true' : 'false');
    });
    if (location.hash !== '#' + m.id) {
      try { history.replaceState(null, '', '#' + m.id); } catch (e) { location.hash = m.id; }
    }
    renderStudyName();
    selectFirstVisibleTab();

    if (changed && isUserAction) {
      resetScroll();
      /* Antes, al pasar al anidado se tiraban los nombres de pieza si alguno
         se repetia entre operadores. Ya no hace falta (F-02): en el anidado
         la identidad es el par operador|pieza, asi que repetir "1" es legal.
         Tirarlos era ademas la unica parte del cambio de metodo que ocurria
         en silencio, sin decir que se perdia. */
      state.standard = {};
      state.codedOk = '';             // otro metodo, otra pregunta
      renderNameInputs();
      if (!$('captureSection').hidden) {
        buildDataTable(false);          // sin preservar: la tabla nace vacia
        validateLive();
        showMessages($('configMsg'), [], [methodSwitchNote(m)]);
        state.result = null; state.stamp = null;
        $('resultsSection').hidden = true;
        resetResultViz();
        refreshStale();
      }
    }
    if (changed) notifyState('method');
    return m.id;
  }

  /** Cuantas celdas de captura traen algo escrito. */
  function capturedCount() {
    return inputs().filter(function (i) { return i.value.trim() !== ''; }).length;
  }

  /* Las pestanas de resultados no son las mismas en todos los metodos
     (Componentes/ANOVA contra Concordancia/Kappa). Si la activa se oculto al
     cambiar de metodo, el panel quedaria en blanco sin explicacion. */
  function selectFirstVisibleTab() {
    var buttons = [].slice.call(document.querySelectorAll('.tab-btn'));
    var visible = buttons.filter(function (b) { return !b.hidden; });
    if (!visible.length) return;
    var active = visible.filter(function (b) { return b.classList.contains('active'); });
    if (active.length) return;
    visible[0].click();
  }

  /* Al cambiar de metodo la tabla queda vacia. El aviso no dice "se borro" y
     ya: dice que supone el metodo nuevo, que es lo que hay que tener en la
     cabeza al recapturar. */
  function methodSwitchNote(m) {
    if (m.id === 'anidado') {
      return 'Método cambiado a anidado; la tabla quedó vacía. Cada renglón es un lote y cada muestra ' +
        'es otra pieza de ese lote.';
    }
    if (m.id === 'distribucion') {
      return 'Método cambiado a identificación de distribución; la tabla quedó vacía. Las mediciones van ' +
        'en una columna, sin especificación.';
    }
    if (m.id === 'capacidad') {
      return 'Método cambiado a capacidad; la tabla quedó vacía. Las mediciones van en el orden en que ' +
        'se tomaron las piezas.';
    }
    if (m.id === 'atributos') {
      return 'Método cambiado a atributos; la tabla quedó vacía. Cada celda es una categoría. Con el ' +
        'estándar (la clasificación correcta de cada pieza) se evalúa si los evaluadores aciertan; ' +
        'sin él, solo si coinciden.';
    }
    return 'Método cambiado a cruzado; la tabla quedó vacía. En el cruzado todos los operadores ' +
      'miden las mismas piezas; si cada operador midió piezas distintas, el estudio es anidado.';
  }

  /* Menu de metodos: un boton que dice el metodo activo y abre un panel con
     las opciones agrupadas por proposito. Reemplaza al riel de botones, que
     ya no cabia con cuatro metodos. */
  function openMethodMenu() {
    $('methodPanel').hidden = false;
    $('methodMenuBtn').setAttribute('aria-expanded', 'true');
    var active = document.querySelector('.method-opt.active') || document.querySelector('.method-opt');
    if (active) active.focus();
  }
  function closeMethodMenu() {
    if (!$('methodPanel')) return;
    $('methodPanel').hidden = true;
    $('methodMenuBtn').setAttribute('aria-expanded', 'false');
  }
  function syncMethodMenu(m) {
    if (!$('methodMenuName')) return;
    var btn = document.querySelector('.method-opt[data-method="' + m.id + '"]');
    $('methodMenuName').textContent = btn ? btn.querySelector('.mo-name').textContent : m.badge;
    $('methodMenuFamily').textContent = btn ? btn.closest('.method-group').dataset.family : '';
  }

  function initMethods() {
    applyMethod((location.hash || '').replace('#', '') || 'cruzado', false);
    [].slice.call(document.querySelectorAll('.method-opt')).forEach(function (btn) {
      btn.addEventListener('click', function () { closeMethodMenu(); applyMethod(btn.dataset.method, true); });
    });
    var trigger = $('methodMenuBtn');
    if (trigger) {
      trigger.addEventListener('click', function (e) {
        e.stopPropagation();
        if ($('methodPanel').hidden) openMethodMenu(); else closeMethodMenu();
      });
      document.addEventListener('click', function (e) {
        if (!$('methodPanel').hidden && !$('methodPanel').contains(e.target)) closeMethodMenu();
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !$('methodPanel').hidden) { closeMethodMenu(); trigger.focus(); }
      });
    }
    window.addEventListener('hashchange', function () {
      applyMethod((location.hash || '').replace('#', ''), true);
    });
  }

  /* ------------------------------------------------------------------ *
   * Pestañas del panel de resultados (Componentes / ANOVA / Graficas / Notas)
   * ------------------------------------------------------------------ */
  function initTabs() {
    var buttons = [].slice.call(document.querySelectorAll('.tab-btn'));
    var panels = [].slice.call(document.querySelectorAll('.tab-panel'));
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var name = btn.dataset.tab;
        buttons.forEach(function (b) {
          var active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        panels.forEach(function (p) { p.hidden = p.dataset.panel !== name; });
        // Chart.js dibuja mal si el lienzo estaba oculto (0x0) al crearlo.
        if (name === 'graficas') MSACharts.resizeAll();
      });
    });
  }

  /* ------------------------------------------------------------------ *
   * Paso 1 - configuracion
   * ------------------------------------------------------------------ */
  function defaultNames(prefix, n, existing) {
    var out = [];
    for (var i = 0; i < n; i++) out.push((existing && existing[i]) || (prefix + ' ' + (i + 1)));
    return out;
  }

  /* El nombre del estudio no entra en ningun calculo: identifica el archivo que
     exportas y encabezara el reporte impreso. Se refleja en la barra superior y
     en el titulo de la pestana para saber que estudio esta abierto. */
  function studyName() { return $('studyName').value.trim(); }

  function renderStudyName() {
    var name = studyName();
    $('studyLabel').textContent = name;
    /* El titulo sale del badge del metodo activo. Antes se armaba con un if
       de dos ramas, asi que en atributos la pestana decia "ANOVA cruzado". */
    document.title = (name ? name + ' - ' : '') + 'MSA Toolkit - ' + activeMethod().badge;
  }

  /* Nombre de archivo a partir del nombre del estudio: sin acentos ni signos,
     para que no dependa del sistema de archivos de quien lo abra. */
  function studyFileName(ext) {
    var slug = studyName().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60);
    return (slug || 'estudio-gage-rr') + '.' + ext;
  }

  /* Piezas del operador oi. Es el unico punto donde los dos metodos difieren
     en la estructura de la captura: en el cruzado todos comparten la lista, en
     el anidado cada uno trae la suya. */
  function partsOfOperator(oi) {
    return isNested() ? (state.partsByOperator[oi] || []) : state.parts;
  }
  function partsPerOperator() {
    return isNested() ? (state.partsByOperator[0] || []).length : state.parts.length;
  }

  function renderNameInputs() {
    var L = sizeLimits();
    var nOp = clamp(parseInt($('numOperators').value, 10), L.opMin, L.opMax, L.opMin === 1 ? 1 : 3);
    var nPart = clamp(parseInt($('numParts').value, 10), L.partMin, L.partMax, L.partDefault);
    state.operators = colStudy() ? ['Proceso'] : defaultNames('Operador', nOp, state.operators);
    /* Los nombres por omision siguen al metodo: "Subgrupo 3" en capacidad,
       "Pieza 3" en los demas. Un nombre escrito a mano se conserva. */
    var partPrefix = colStudy() ? 'Subgrupo' : 'Pieza';
    state.parts = defaultNames(partPrefix, nPart, (state.parts || []).map(function (v) {
      return /^(Pieza|Subgrupo) \d+$/.test(v) ? '' : v;
    }));
    /* La numeracion por omision corre de largo (1..30), que es como se etiqueta
       un lote del que se van sacando piezas. Es una SUGERENCIA, no un
       requisito: numerar 1..n dentro de cada operador tambien es valido, y es
       la convencion mas comun en destructivas. Ver F-02 y assets/js/design.js. */
    var prevByOperator = state.partsByOperator || [];
    state.partsByOperator = [];
    for (var o = 0; o < nOp; o++) {
      var prev = prevByOperator[o] || [];
      var group = [];
      for (var p = 0; p < nPart; p++) group.push(prev[p] || ('Lote ' + (o * nPart + p + 1)));
      state.partsByOperator.push(group);
    }

    fill($('operatorNames'), state.operators, function (i, v) { state.operators[i] = v; });
    if (isNested()) {
      fillGrouped($('partNames'), state.partsByOperator, state.operators, function (o, i, v) {
        state.partsByOperator[o][i] = v;
      });
    } else {
      fill($('partNames'), state.parts, function (i, v) { state.parts[i] = v; });
    }
  }

  function nameInput(value, label, onChange) {
    var inp = document.createElement('input');
    inp.type = 'text'; inp.value = value; inp.setAttribute('aria-label', label);
    inp.addEventListener('input', function () { onChange(inp.value); });
    return inp;
  }

  /* Pegar una columna de nombres copiada de Excel. Antes caian todos en la
     casilla donde se pegaba, en una sola linea; ahora se reparten hacia abajo
     desde ahi, igual que las mediciones en la tabla de captura. Si traen mas
     nombres de los que caben, la lista crece (hasta el maximo del campo de
     tamano): pegar 14 piezas en un estudio de 10 deja un estudio de 14.

     La lectura del texto es de paste.js; aqui solo se aplica. Se escribe en
     `state` y se vuelven a pintar las casillas con renderNameInputs, que es
     el unico que sabe armarlas (agrupadas por operador en el anidado). */
  function wireNamePaste(host, kind) {
    host.addEventListener('paste', function (ev) {
      var target = ev.target;
      if (!target || target.tagName !== 'INPUT') return;
      var text = (ev.clipboardData || window.clipboardData).getData('text');
      if (!text || !MSAPaste.isBlock(text)) return;    // un nombre suelto: lo normal
      var nested = kind === 'parts' && isNested();
      // Operadores y piezas del cruzado no admiten repetidos; las del anidado si.
      var got = MSAPaste.names(text, { unique: !nested });
      if (!got.names.length) return;
      ev.preventDefault();

      var boxes = [].slice.call(host.querySelectorAll('input'));
      var start = Math.max(0, boxes.indexOf(target));
      var sizeField = kind === 'operators' ? $('numOperators') : $('numParts');
      var max = parseInt(sizeField.max, 10);
      var room = boxes.length - start;
      // Crecer la lista solo donde es una lista plana. En el anidado las piezas
      // van en grupos por operador, y no hay una manera unica de repartir las
      // que sobran entre mas piezas por operador o mas operadores.
      if (!nested && got.names.length > room) {
        var size = Math.min(max, start + got.names.length);
        sizeField.value = size;
        room = size - start;
      }
      var placed = got.names.slice(0, room), extra = got.names.length - placed.length;

      placed.forEach(function (name, i) {
        var at = start + i;
        if (kind === 'operators') state.operators[at] = name;
        else if (nested) {
          var per = partsPerOperator();
          state.partsByOperator[Math.floor(at / per)][at % per] = name;
        } else state.parts[at] = name;
      });
      validateConfig();
      renderNameInputs();

      var notes = [], what = kind === 'operators' ? 'operador' : activeMethod().partWord.toLowerCase();
      if (got.header) notes.push('Se descartó "' + got.header + '": es el título de la columna, no un nombre.');
      if (got.repeated) {
        notes.push('Venían ' + got.repeated + (got.repeated === 1 ? ' nombre de ' + what + ' repetido' : ' nombres de ' + what + ' repetidos') + ' (la columna de una ' +
          'tabla con un renglón por medición): se tomó cada uno una sola vez.');
      }
      if (extra > 0) {
        notes.push('Se pegaron ' + got.names.length + ' nombres de ' + what + ' y caben ' + placed.length +
          (nested ? ' desde esa casilla; en el anidado la lista depende del número de lotes por operador.'
                  : ' (el máximo es ' + max + ').') +
          ' Quedaron fuera: ' + got.names.slice(placed.length).join(', ') + '.');
      }
      if (notes.length) showMessages($('configMsg'), [], notes);

      var after = [].slice.call(host.querySelectorAll('input'));
      var last = after[start + placed.length - 1];
      if (last) last.focus();
      notifyState('names');
    });
  }

  function fill(host, arr, onChange) {
    host.innerHTML = '';
    arr.forEach(function (name, i) {
      host.appendChild(nameInput(name, 'Nombre ' + (i + 1), function (v) { onChange(i, v); }));
    });
  }

  /* Anidado: las piezas se listan bajo el operador que las midio. Sin el
     encabezado, una lista de 30 nombres corridos no dice de quien es cada uno. */
  function fillGrouped(host, groups, opNames, onChange) {
    host.innerHTML = '';
    groups.forEach(function (group, o) {
      var head = document.createElement('div');
      head.className = 'namelist-group';
      head.textContent = opNames[o] || ('Operador ' + (o + 1));
      host.appendChild(head);
      group.forEach(function (name, i) {
        host.appendChild(nameInput(name, (opNames[o] || '') + ', lote ' + (i + 1),
          function (v) { onChange(o, i, v); }));
      });
    });
  }

  function clamp(v, lo, hi, dflt) {
    if (!isFinite(v)) return dflt;
    return Math.min(hi, Math.max(lo, v));
  }

  /* Validacion de los tres tamanos del estudio. Antes solo se recortaban en
     silencio (clamp): escribir 1 operador dejaba el campo en 1 pero el estudio
     se armaba con 2, sin marca ni aviso. Ahora el campo se marca en rojo, el
     motivo aparece en el mensaje de la tarjeta y "Generar tabla" se bloquea
     hasta corregirlo. Los limites salen de los atributos min/max del propio
     input, para no repetirlos aqui. */
  var CONFIG_FIELDS = [
    { id: 'numOperators', label: function () { return 'Operadores'; } },
    { id: 'numParts', label: function () { return activeMethod().partsLabel; } },
    { id: 'numReplicates', label: function () { return activeMethod().repsLabel; } }
  ];

  function configErrors() {
    var errs = [];
    if (columnMode()) {
      var el = $('numMeasurements'), n = parseInt($('subgroupSize').value, 10) || 1;
      var L = sizeLimits(), v = parseInt(el.value, 10);
      var bad = !isFinite(v) || String(el.value).trim() === '' || Math.floor(v / n) < L.partMin || Math.floor(v / n) > L.partMax;
      el.classList.toggle('invalid', bad);
      el.setAttribute('aria-invalid', bad ? 'true' : 'false');
      if (bad) errs.push('Mediciones: con subgrupos de ' + n + ', entre ' + (L.partMin * n) + ' y ' + (L.partMax * n) +
        ' (de ' + L.partMin + ' a ' + L.partMax + ' subgrupos).');
      return errs;
    }
    CONFIG_FIELDS.forEach(function (f) {
      var el = $(f.id);
      var lo = parseInt(el.min, 10), hi = parseInt(el.max, 10);
      var v = parseInt(el.value, 10);
      var bad = !isFinite(v) || String(el.value).trim() === '' || v < lo || v > hi;
      el.classList.toggle('invalid', bad);
      el.setAttribute('aria-invalid', bad ? 'true' : 'false');
      if (bad) errs.push(f.label() + ': un número entero entre ' + lo + ' y ' + hi + '.');
    });
    return errs;
  }

  function validateConfig() {
    var errs = configErrors();
    if (errs.length) showMessages($('configMsg'), errs, []);
    else clearMessages($('configMsg'));
    $('generateBtn').disabled = errs.length > 0;
    return errs.length === 0;
  }

  /* ------------------------------------------------------------------ *
   * Paso 2 - tabla de captura
   * ------------------------------------------------------------------ */
  /* Las categorias del estudio, leidas del campo de configuracion. Se limpian
     y se quitan repetidas: escribir "Pasa, Pasa, No pasa" no crea tres. */
  function parseCategories() {
    var raw = ($('categories') ? $('categories').value : '') || '';
    var out = [];
    raw.split(',').forEach(function (c) {
      var t = c.trim();
      if (t && out.indexOf(t) < 0) out.push(t);
    });
    return out;
  }

  /* El desplegable de "categoria de rechazo" se rearma cuando cambian las
     categorias, conservando la eleccion si sigue existiendo. Solo tiene
     sentido con dos: con tres o mas no hay una decision binaria que juzgar.

     La primera opcion va VACIA y es la que queda mientras nadie elija. Antes
     se preseleccionaba cats[1] -la segunda categoria de la lista-, asi que un
     archivo importado, cuyas categorias salen en orden de aparicion en los
     datos, podia dejar elegido el lado equivocado sin decir nada: la fuga y
     la falsa alarma salian intercambiadas. No se adivina. */
  function renderRejectOptions() {
    var sel = $('rejectCategory');
    if (!sel) return;
    var cats = parseCategories(), prev = sel.value;
    sel.innerHTML = '<option value="">(elige cuál es no conforme)</option>' +
      cats.map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
      }).join('');
    sel.value = cats.indexOf(prev) >= 0 ? prev : '';
    sel.disabled = cats.length !== 2;
    sel.title = cats.length === 2
      ? 'La categoría que significa pieza no conforme. Sin elegirla no se calculan efectividad, ' +
        'fuga ni falsa alarma.'
      : 'Solo aplica con dos categorías: con más no hay decisión binaria que juzgar.';
    markRejectNeeded();
  }

  /* Marca el desplegable solo cuando la eleccion de verdad hace falta: metodo
     de atributos, dos categorias y estandar capturado. Sin estandar no hay
     efectividad ni errores que calcular, asi que pedirla seria ruido. */
  function markRejectNeeded() {
    var sel = $('rejectCategory');
    if (!sel) return;
    var need = isAttribute() && parseCategories().length === 2 && !sel.value &&
               Object.keys(readStandard()).length > 0;
    sel.classList.toggle('invalid', need);
    sel.setAttribute('aria-invalid', need ? 'true' : 'false');
  }

  /* El estandar es una propiedad de la pieza, asi que se captura una vez por
     pieza y no una vez por medicion. Vacio significa "no lo tengo", que es un
     estudio valido: se mide acuerdo entre evaluadores y nada mas. */
  function buildStandardTable() {
    var cats = parseCategories();
    var h = '<thead><tr><th class="col-part">Pieza</th>' +
            '<th class="col-meas">Clasificación correcta</th></tr></thead><tbody>';
    state.parts.forEach(function (pt) {
      var cur = state.standard[pt] || '';
      h += '<tr><td class="col-part">' + esc(pt) + '</td><td class="col-meas">' +
           '<select data-std-part="' + esc(pt) + '" aria-label="Estándar de ' + esc(pt) + '">' +
           '<option value="">(sin estándar)</option>' +
           cats.map(function (c) {
             return '<option value="' + esc(c) + '"' + (c === cur ? ' selected' : '') + '>' +
                    esc(c) + '</option>';
           }).join('') +
           '</select></td></tr>';
    });
    $('standardTable').innerHTML = h + '</tbody>';
    [].slice.call($('standardTable').querySelectorAll('select')).forEach(function (sel) {
      sel.addEventListener('change', function () {
        state.standard[sel.dataset.stdPart] = sel.value;
        validateLive();
      });
    });
  }

  function readStandard() {
    var map = {};
    if (!isAttribute()) return map;
    [].slice.call($('standardTable').querySelectorAll('select')).forEach(function (sel) {
      if (sel.value) map[sel.dataset.stdPart] = sel.value;
    });
    return map;
  }

  function buildDataTable(preserve) {
    /* En una columna, el tamano de subgrupo que se ve en el selector manda:
       los campos ocultos (piezas y replicas) se recalculan de el antes de
       armar la tabla. Si no, podian quedar con valores de otro metodo y la
       tabla salia en subgrupos de 3 con el selector en 1. */
    if (columnMode()) capDerive(false);
    if (!validateConfig()) return false;
    var previous = preserve ? readValues() : {};
    var SL = sizeLimits();
    state.replicates = clamp(parseInt($('numReplicates').value, 10), SL.repMin, SL.repMax, SL.repDefault);

    var ops = colStudy() ? ['Proceso'] : state.operators.map(trimOrDefault('Operador'));
    state.operators = ops;
    if (isNested()) {
      state.partsByOperator = state.partsByOperator.map(function (g, o) {
        return g.map(function (v, i) {
          var t = String(v || '').trim();
          return t || ('Lote ' + (o * g.length + i + 1));
        });
      });
    } else {
      state.parts = state.parts.map(trimOrDefault(colStudy() ? 'Subgrupo' : 'Pieza'));
    }
    /* Nombres repetidos. Que cuenta como repetido depende del metodo, y ahi
       estaba F-02: en el anidado la identidad de una pieza es el par
       operador|pieza, asi que "1" bajo Ana y "1" bajo Beto son dos piezas
       distintas y la captura es legal. Solo repetir un nombre DENTRO del
       mismo operador es un error, porque ahi si serian la misma celda.
       En el cruzado, en cambio, la lista de piezas es una sola y compartida:
       cualquier repeticion es un error. */
    var dup = firstDuplicate(ops) ||
              (isNested() ? firstDuplicateWithin(state.partsByOperator)
                          : firstDuplicate(state.parts));
    if (dup) {
      showMessages($('configMsg'), [isNested()
        ? 'Nombre de lote repetido en un mismo operador ("' + dup + '"); entre operadores sí se puede repetir.'
        : 'Nombre repetido ("' + dup + '"): cada operador y cada pieza lleva un nombre único.'], []);
      return false;
    }
    clearMessages($('configMsg'));
    /* Repetidos ENTRE operadores: legal, y se dice lo que significa antes de
       capturar, no despues de calcular. Los dos textos salen de design.js. */
    if (isNested()) {
      var notes = MSADesign.repeatedLabelNotes(MSADesign.observe(state.partsByOperator));
      if (notes.length) showMessages($('configMsg'), [], notes);
    }

    // Clases explicitas por columna. No dependemos de :first-child, que alineaba
    // distinto la primera fila de cada operador: ahi la celda de pieza es el
    // segundo hijo, porque el th del operador ocupa el primero.
    var words = activeMethod();
    var cap = colStudy();
    var thead = '<thead><tr>' + (cap ? '' : '<th class="col-op">Operador</th>') + '<th class="col-part">' +
                words.partWord + '</th>';
    for (var k = 1; k <= state.replicates; k++) {
      thead += '<th class="col-meas">' + words.repWord + ' ' + k + '</th>';
    }
    thead += '</tr></thead>';

    var cats = parseCategories();
    var body = '<tbody>';
    ops.forEach(function (op, oi) {
      var parts = partsOfOperator(oi);
      parts.forEach(function (pt, pi) {
        body += '<tr' + (pi === 0 && oi > 0 ? ' class="group-start"' : '') + '>';
        if (pi === 0 && !cap) {
          body += '<th class="col-op" rowspan="' + parts.length + '" scope="rowgroup">' +
                  esc(op) + '</th>';
        }
        body += '<td class="col-part">' + esc(pt) + '</td>';
        for (var k = 0; k < state.replicates; k++) {
          var key = op + '\u0000' + pt + '\u0000' + k;
          var v = previous[key] === undefined ? '' : previous[key];
          var attrs = ' data-op="' + esc(op) + '" data-part="' + esc(pt) + '" data-rep="' + k +
                      '" data-oi="' + oi + '" data-pi="' + pi + '" aria-label="' +
                      esc((cap ? '' : op + ', ') + pt + ', ' + words.repWord.toLowerCase() + ' ' + (k + 1)) + '"';
          body += '<td class="col-meas">' + (isAttribute()
            ? '<select' + attrs + '><option value=""></option>' +
              cats.map(function (c) {
                return '<option value="' + esc(c) + '"' + (c === v ? ' selected' : '') + '>' +
                       esc(c) + '</option>';
              }).join('') + '</select>'
            : '<input type="text" inputmode="decimal"' + attrs + ' value="' + esc(v) + '">') +
            '</td>';
        }
        body += '</tr>';
      });
    });
    body += '</tbody>';

    if (cap && columnMode()) {
      /* Una sola columna: renglon por medicion, el subgrupo a un lado. Las
         celdas llevan los mismos data-* que en la rejilla y van en el mismo
         orden, asi que leer, validar y calcular no cambian. */
      var parts1 = partsOfOperator(0), idx = 0;
      thead = '<thead><tr><th class="col-idx">#</th><th class="col-part">' + words.partWord +
              '</th><th class="col-meas">Medición</th></tr></thead>';
      body = '<tbody>';
      parts1.forEach(function (pt, pi) {
        for (var r = 0; r < state.replicates; r++) {
          var key1 = 'Proceso\u0000' + pt + '\u0000' + r;
          var v1 = previous[key1] === undefined ? '' : previous[key1];
          idx++;
          body += '<tr' + (r === 0 && pi > 0 ? ' class="group-start"' : '') + '><td class="col-idx">' + idx + '</td>' +
            (r === 0 ? '<td class="col-part" rowspan="' + state.replicates + '">' + esc(pt) + '</td>' : '') +
            '<td class="col-meas"><input type="text" inputmode="decimal" data-op="Proceso" data-part="' + esc(pt) +
            '" data-rep="' + r + '" data-oi="0" data-pi="' + pi + '" aria-label="Medición ' + idx + ', ' + esc(pt) +
            '" value="' + esc(v1) + '"></td></tr>';
        }
      });
      body += '</tbody>';
    }
    $('dataTable').innerHTML = thead + body;
    $('dataTable').classList.toggle('cap-column-table', cap && columnMode());
    if (isAttribute()) buildStandardTable();
    $('captureSection').hidden = false;
    syncGenerateLabel();
    wirePaste();
    notifyState('table');
    return true;
  }

  /* En un estudio nuevo el boton GENERA la tabla; ya generada, la REGENERA
     con el tamano y los nombres nuevos. Decir "Regenerar" antes de que exista
     ninguna tabla hacia pensar que ya habia una. */
  function syncGenerateLabel() {
    $('generateBtn').textContent = $('captureSection').hidden ? 'Generar tabla' : 'Regenerar tabla';
  }

  function trimOrDefault(prefix) {
    return function (v, i) { var t = String(v || '').trim(); return t || (prefix + ' ' + (i + 1)); };
  }
  function firstDuplicate(arr) {
    var seen = {};
    for (var i = 0; i < arr.length; i++) {
      if (seen[arr[i]]) return arr[i];
      seen[arr[i]] = true;
    }
    return null;
  }
  /** El primer nombre repetido DENTRO de algun grupo. Entre grupos no mira. */
  function firstDuplicateWithin(groups) {
    for (var i = 0; i < groups.length; i++) {
      var d = firstDuplicate(groups[i] || []);
      if (d) return d;
    }
    return null;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* Las celdas de captura. En atributos son desplegables y no cajas de texto,
     pero comparten lo que el resto del codigo usa de ellas: value, dataset y
     classList, asi que leer, reubicar por posicion y validar siguen
     funcionando sin saber cual de los dos es. */
  function inputs() { return [].slice.call($('dataTable').querySelectorAll('input, select')); }

  function readValues() {
    var map = {};
    inputs().forEach(function (i) {
      map[i.dataset.op + '\u0000' + i.dataset.part + '\u0000' + i.dataset.rep] = i.value;
    });
    return map;
  }

  /** Pegar un bloque desde Excel: rellena hacia abajo y a la derecha. */
  function wirePaste() {
    inputs().forEach(function (inp) {
      /* Pegar un bloque solo aplica a las cajas de texto. En atributos la
         celda es un desplegable: no hay donde pegar, y el navegador ya
         resuelve escribir la inicial para elegir. */
      if (inp.tagName !== 'INPUT') return;
      inp.addEventListener('paste', function (ev) {
        var text = (ev.clipboardData || window.clipboardData).getData('text');
        if (!text || !MSAPaste.isBlock(text)) return;   // valor simple: comportamiento normal
        ev.preventDefault();

        /* El bloque trae los nombres de operador y pieza y es un estudio
           completo: se arma la tabla con ELLOS (nombres, tamano y mediciones),
           por el mismo camino que importar un archivo. Da igual en que celda
           se pegue, porque el bloque dice donde va cada medicion. */
        var named = MSAPaste.table(text);
        if (named) {
          try {
            var w = activeMethod();
            loadPayload({ data: named.rows }, ['Se armó la tabla con los nombres del bloque pegado: ' +
              named.operators + ' operadores, ' + named.parts + ' ' + w.partWord.toLowerCase() +
              (named.parts === 1 ? '' : 's') + ' y ' + named.replicates + ' ' +
              (isNested() ? w.repCountLabel : 'réplicas') + '.']);
          } catch (e) {
            showMessages($('configMsg'), ['No se pudo leer el bloque pegado: ' + e.message], []);
          }
          return;
        }

        /* Capacidad: una sola columna pegada en la primera celda, con mas
           valores que renglones, es la columna de datos completa (como la
           captura de JASP): se reparte en subgrupos del tamano elegido, en el
           orden en que viene. */
        var colCells = MSAPaste.grid(text);
        var oneColumn = colCells.length > 1 && colCells.every(function (l) { return l.length === 1; });
        if (columnMode() && oneColumn) {
          /* Tabla en una columna: si se pega en la primera celda una columna
             de otro largo, la tabla se ajusta a ella; si no, se llena hacia
             abajo desde donde se pego. */
          var cells = inputs(), at = cells.indexOf(inp);
          if (at === 0 && colCells.length !== cells.length) {
            try { loadCapabilityColumn(colCells.map(function (l) { return l[0]; }), 'pegada'); }
            catch (e) { showMessages($('configMsg'), ['No se pudo acomodar la columna pegada: ' + e.message], []); }
            return;
          }
          MSAPaste.values(text).cells.forEach(function (line, r) {
            if (cells[at + r]) cells[at + r].value = line[0];
          });
          validateLive();
          return;
        }
        if (colStudy() && oneColumn && inputs().indexOf(inp) === 0 &&
            (state.replicates === 1 ? colCells.length !== state.parts.length : colCells.length > state.parts.length)) {
          try {
            loadCapabilityColumn(colCells.map(function (l) { return l[0]; }), 'pegada');
          } catch (e) {
            showMessages($('configMsg'), ['No se pudo repartir la columna pegada: ' + e.message], []);
          }
          return;
        }

        /* Por posicion, como siempre. Si el bloque trae columnas de nombres a
           la izquierda pero no es un estudio completo (las piezas de un solo
           operador, por ejemplo), esas columnas se saltan: antes el texto
           "Pieza 1" acababa en una celda de medicion. */
        var block = MSAPaste.values(text).cells;
        var all = inputs(), start = all.indexOf(inp);
        var cols = state.replicates;
        var startRow = Math.floor(start / cols), startCol = start % cols;
        block.forEach(function (line, r) {
          line.forEach(function (cellValue, c) {
            var idx = (startRow + r) * cols + (startCol + c);
            if (startCol + c < cols && all[idx]) all[idx].value = cellValue;
          });
        });
        validateLive();
      });
    });
    inputs().forEach(function (i) {
      i.addEventListener('input', validateLive);
      if (i.tagName === 'SELECT') i.addEventListener('change', validateLive);
    });
  }

  /* Capacidad desde una sola columna (pegada o importada): los valores se
     reparten en subgrupos del tamano elegido, en el orden en que vienen. Lo
     que no completa un subgrupo al final se deja fuera y se dice cuales
     valores fueron: nada se pierde callado. */
  function loadCapabilityColumn(raw, origin) {
    var vals = raw.map(function (v) { return String(v || '').trim(); }).filter(function (v) { return v !== ''; });
    var numeric = function (v) { return isFinite(Number(v.replace(',', '.'))); };
    var header = vals.length && !numeric(vals[0]) ? vals.shift() : null;
    var bad = vals.filter(function (v) { return !numeric(v); });
    if (bad.length) throw new Error('la columna trae valores que no son números: ' + bad.slice(0, 3).join(', '));
    var L = sizeLimits();
    var n = clamp(parseInt($('numReplicates').value, 10), L.repMin, L.repMax, L.repDefault);
    var k = Math.floor(vals.length / n);
    if (k < 2) throw new Error('con ' + vals.length + ' valores no alcanzan 2 subgrupos de ' + n + '.');
    if (k > L.partMax) throw new Error('salen ' + k + ' subgrupos y el máximo es ' + L.partMax + '.');
    var rows = [];
    for (var g = 0; g < k; g++) {
      for (var j = 0; j < n; j++) {
        rows.push({ operator: 'Proceso', part: 'Subgrupo ' + (g + 1), replicate: j + 1, value: vals[g * n + j] });
      }
    }
    var extra = vals.slice(k * n);
    var notes = [n === 1
      ? 'Columna ' + origin + ': ' + k + ' mediciones individuales, en el orden en que vienen.'
      : 'Columna ' + origin + ': ' + vals.length + ' mediciones repartidas en ' + k + ' subgrupos de ' + n +
        ', en el orden en que vienen (las ' + n + ' primeras son el subgrupo 1, y así).'];
    if (header) notes.push('Se descartó "' + header + '": es el título de la columna, no una medición.');
    if (extra.length) {
      notes.push('Sobr' + (extra.length === 1 ? 'ó 1 medición' : 'aron ' + extra.length + ' mediciones') +
        ' al final (' + extra.join(', ') + ') que no completa' + (extra.length === 1 ? '' : 'n') +
        ' un subgrupo de ' + n + (extra.length === 1 ? ': quedó fuera del estudio.' : ': quedaron fuera del estudio.'));
    }
    state.parts = [];
    loadPayload({ method: isDist() ? 'distribucion' : 'capacidad', data: rows }, notes);
    if (columnMode()) { $('numMeasurements').value = vals.length; capDerive(false); }
  }

  /* --- Capacidad en una columna --------------------------------------
     Como en JASP: se dice cuantas mediciones son y de que tamano es cada
     subgrupo (desplegable), y la tabla sale en UNA columna, en orden de
     tiempo. Por dentro sigue siendo la rejilla subgrupo x medicion: los
     campos ocultos numParts y numReplicates salen de estos dos. */
  function columnMode() { return isDist() || (isCapability() && $('capFormat').value === 'column'); }
  function syncCapFormat() {
    document.documentElement.setAttribute('data-cap-format', $('capFormat').value);
  }
  function setSubgroupSize(n) {
    var sel = $('subgroupSize');
    if (![].some.call(sel.options, function (o) { return Number(o.value) === n; })) {
      var o = document.createElement('option'); o.value = String(n); o.textContent = String(n);
      sel.appendChild(o);
    }
    sel.value = String(n);
  }
  /** Rellena los campos ocultos y explica cuantos subgrupos salen. Con
      `user` = true (lo cambio la persona) revalida y rehace los nombres. */
  function capDerive(user) {
    if (!colStudy()) return;
    var box = $('capDerived');
    if (!columnMode()) { box.textContent = ''; if (user) validateConfig(); return; }
    var N = parseInt($('numMeasurements').value, 10), n = parseInt($('subgroupSize').value, 10) || 1;
    var k = isFinite(N) ? Math.floor(N / n) : 0, extra = isFinite(N) ? N - k * n : 0;
    $('numReplicates').value = n;
    if (k >= 2) $('numParts').value = k;
    box.textContent = !isFinite(N) || k < 2 ? ''
      : (n === 1 ? N + ' mediciones individuales.'
         : k + ' subgrupos de ' + n + ': las mediciones 1 a ' + n + ' son el subgrupo 1, las ' + (n + 1) +
           ' a ' + (2 * n) + ' el subgrupo 2, y así.') +
        (extra ? ' Sobra' + (extra === 1 ? ' 1 medición' : 'n ' + extra + ' mediciones') +
                 ' para completar otro subgrupo: no entra' + (extra === 1 ? '' : 'n') + ' en la tabla.' : '');
    if (user && validateConfig()) renderNameInputs();
  }

  function collectRows() {
    /* En atributos el valor es una categoria: no se toca. En los metodos de
       variables se admite coma decimal y se normaliza a punto. */
    var attr = isAttribute(), std = attr ? readStandard() : null;
    return inputs().map(function (i) {
      var row = { operator: i.dataset.op, part: i.dataset.part,
                  replicate: Number(i.dataset.rep) + 1,
                  value: attr ? i.value.trim() : i.value.trim().replace(',', '.') };
      if (attr && std[row.part]) row.standard = std[row.part];
      return row;
    });
  }

  /* ------------------------------------------------------------------ *
   * F-05 - Un resultado deja de valer en cuanto cambian sus datos
   *
   * Editar una celda disparaba validateLive(), que solo movia el contador y
   * el boton. `state.result` seguia ahi, el panel seguia visible y el rotulo
   * decia "actualizado al escribir". Al imprimir, el encabezado y las tablas
   * salian del resultado VIEJO mientras el anexo se armaba leyendo el DOM
   * ACTUAL, y el anexo cerraba afirmando que "los calculos de este reporte
   * salen exactamente de estos datos". En ese escenario la frase es falsa, en
   * un documento que sirve para liberar un instrumento.
   *
   * Los campos de opciones (alfa, LSL/USL, multiplicador...) si recalculaban
   * al cambiar; las celdas de medicion no. La huella cubre los dos, para que
   * no haya una tercera cosa que se olvide manana.
   * ------------------------------------------------------------------ */
  var STAMP_FIELDS = ['alpha', 'interactionMode', 'svMultiplier', 'fDenominator',
                      'lsl', 'usl', 'tolerance', 'processMean', 'historicalSigma',
                      'categories', 'rejectCategory', 'confLevel', 'withinMethod',
                      'target', 'lslKind', 'uslKind', 'capConf', 'capFormat'];

  /** Huella de lo que hay AHORA en pantalla. Barata: solo lee valores. */
  function captureStamp() {
    var parts = [state.method];
    inputs().forEach(function (i) {
      parts.push(i.dataset.op + '\u0001' + i.dataset.part + '\u0001' + i.dataset.rep +
                 '\u0001' + i.value.trim());
    });
    if (isAttribute()) {
      var std = readStandard();
      Object.keys(std).sort().forEach(function (k) { parts.push('std:' + k + '\u0001' + std[k]); });
    }
    STAMP_FIELDS.forEach(function (id) {
      var el = $(id);
      if (el) parts.push(id + '\u0001' + el.value);
    });
    return parts.join('\u0002');
  }

  /** true si hay un resultado publicado y ya no corresponde a lo capturado. */
  function resultIsStale() {
    return !!(state.result && state.stamp !== null && captureStamp() !== state.stamp);
  }

  /* Se dice, se atenua y se bloquea la impresion. No se borra el resultado:
     esconder unos numeros que alguien acaba de mirar confunde mas que
     atenuarlos, y recalcular esta a un clic dentro del propio aviso. */
  function refreshStale() {
    var stale = resultIsStale();
    var banner = $('resultStale'), body = $('resultBody'), live = $('resultsLive');
    if (banner) banner.hidden = !stale;
    if (body) body.classList.toggle('stale', stale);
    if (live) {
      live.classList.toggle('stale', stale);
      live.textContent = stale ? 'resultados desactualizados: pulsa Calcular'
                               : 'se actualizan al pulsar Calcular';
    }
    var print = $('printBtn');
    if (print) {
      print.disabled = stale;
      print.title = stale
        ? 'Los datos cambiaron después de calcular. Vuelve a calcular antes de imprimir: el reporte ' +
          'mezclaría el resultado viejo con las mediciones nuevas.'
        : '';
    }
    return stale;
  }

  function validateLive() {
    /* En atributos no hay nada que validar como numero: la celda solo puede
       tener una de las categorias, porque es un desplegable. Lo unico que se
       comprueba es que este contestada. */
    var attr = isAttribute();
    var bad = 0;
    inputs().forEach(function (i) {
      if (attr) { i.classList.remove('invalid'); return; }
      var v = i.value.trim().replace(',', '.');
      var ok = v === '' || isFinite(Number(v));
      i.classList.toggle('invalid', !ok);
      if (!ok) bad++;
    });
    var empty = inputs().filter(function (i) { return i.value.trim() === ''; }).length;
    $('calcBtn').disabled = bad > 0 || empty > 0;

    var msg;
    if (bad > 0) msg = bad + (bad === 1 ? ' valor no numérico' : ' valores no numéricos');
    else if (empty > 0) msg = empty + (attr ? (empty === 1 ? ' clasificación por capturar' : ' clasificaciones por capturar')
                                         : (empty === 1 ? ' celda por capturar' : ' celdas por capturar'));
    else msg = 'Datos completos';
    /* El estandar es opcional, asi que no bloquea el calculo; pero a medias no
       sirve, y conviene decirlo mientras se captura y no al final. */
    if (attr && !empty && !bad) {
      var std = readStandard(), n = Object.keys(std).length;
      if (n > 0 && n < state.parts.length) {
        msg = 'Datos completos, estándar a medias (' + n + ' de ' + state.parts.length + ')';
      } else if (n > 0 && parseCategories().length === 2 && !$('rejectCategory').value) {
        msg = 'Datos completos, falta elegir la categoría de rechazo';
      }
    }
    if (attr) markRejectNeeded();
    refreshStale();                 // F-05: el resultado publicado puede haber caducado
    $('captureStatus').textContent = msg;
    $('captureStatus').style.color = (bad || empty) ? 'var(--warn)' : 'var(--ok)';
    notifyState('capture');
  }

  /* ------------------------------------------------------------------ *
   * Paso 3 - calculo y resultados
   * ------------------------------------------------------------------ */
  /* Lee un campo numerico admitiendo coma decimal (5,0) ademas de punto.
     Devuelve '' si esta vacio, o null si tiene algo que no es un numero. */
  var SPEC_LABELS = { lsl: 'LSL', usl: 'USL', tolerance: 'Tolerancia',
                      historicalSigma: 'Sigma histórica del proceso',
                      processMean: 'Media histórica del proceso' };

  function readSpecs() {
    var values = {}, errors = [];
    Object.keys(SPEC_LABELS).forEach(function (id) {
      var el = $(id), raw = el.value.trim().replace(',', '.');
      if (raw === '') { values[id] = ''; el.classList.remove('invalid'); return; }
      if (!isFinite(Number(raw))) {
        errors.push(SPEC_LABELS[id] + ': "' + el.value.trim() + '" no es un número válido.');
        el.classList.add('invalid');
        values[id] = '';
        return;
      }
      el.classList.remove('invalid');
      values[id] = raw;
    });

    // Avisos sobre la tolerancia, para que nunca desaparezca en silencio.
    var hasTol = values.tolerance !== '';
    var hasBoth = values.lsl !== '' && values.usl !== '';
    if (hasBoth && !hasTol && Number(values.usl) <= Number(values.lsl)) {
      errors.push('USL (' + values.usl + ') debe ser mayor que LSL (' + values.lsl + ').');
    }
    if (hasTol && Number(values.tolerance) <= 0) {
      errors.push('La tolerancia debe ser mayor que cero.');
    }
    return { values: values, errors: errors };
  }

  function resetResultViz() {
    MSACharts.destroyAll();
    /* El resumen de atributos vive en #verdicts; el de variables se vacia y se
       esconde solo, con su propio `hidden`, dentro de renderMsaSummary. */
    var av = $('verdicts');
    if (av) av.innerHTML = '';
    var ms = $('msaSummary');
    if (ms) { ms.innerHTML = ''; ms.hidden = true; }
    var cs = $('capSummary');
    if (cs) { cs.innerHTML = ''; cs.hidden = true; }
    var ds = $('distSummary');
    if (ds) { ds.innerHTML = ''; ds.hidden = true; }
  }

  /* --- Identificacion de distribucion ---------------------------------- */
  function distP(c) { return MSADist.pText(c); }
  function g6(v) { return v === null || !isFinite(v) ? '-' : String(Number(v.toPrecision(5))); }
  function renderDistSummary(r) {
    var box = $('distSummary');
    if (!box) return;
    var best = null;
    r.candidates.forEach(function (c) { if (c.id === r.best) best = c; });
    var fitting = r.candidates.filter(function (c) { return c.fits; });
    var h = ['<div class="card"><div class="card-head"><h3 class="card-title">Identificación de distribución</h3></div>'];
    h.push('<div class="cap-leads">');
    h.push(leadBlock({
      k: 'Mejor ajuste', value: best ? best.name : 'Ninguna',
      foot: best ? 'AIC ' + best.aic.toFixed(1) + ' · Anderson-Darling p ' + (distP(best).charAt(0) === '<' ? '' : '= ') + distP(best)
                 : 'Todas las candidatas con p < ' + r.alpha + ' en Anderson-Darling.'
    }));
    h.push(leadBlock({
      k: 'Candidatas que se ajustan', value: fitting.length + ' de ' + r.candidates.filter(function (c) { return c.ad; }).length,
      foot: fitting.length ? fitting.map(function (c) { return esc(c.name); }).join(', ') : 'Anderson-Darling rechaza todas al ' + Math.round(100 * r.alpha) + ' %.'
    }));
    h.push('</div>');
    h.push('<p class="conditions">Mejor ajuste: AIC más bajo entre las candidatas con p ≥ ' + r.alpha +
      ' en Anderson-Darling.</p>');
    h.push('</div>');
    h.push('<div class="card support-card"><div class="card-head"><h3 class="card-title">Datos</h3></div><div class="support">');
    h.push(supportItem('Mediciones', String(r.n), null, 'De ' + g6(r.min) + ' a ' + g6(r.max)));
    h.push(supportItem('Media', g6(r.mean), null, 'Desv. est. ' + g6(r.sd)));
    h.push(supportItem('Sesgo', r.skewness === null ? '-' : k2(r.skewness), null, 'Curtosis en exceso ' + (r.kurtosis === null ? '-' : k2(r.kurtosis))));
    h.push('</div></div>');
    box.innerHTML = h.join('');
    box.hidden = false;
  }
  function renderDistTables(r) {
    var rows = r.candidates.slice().sort(function (a, b) {
      var fa = isFinite(a.aic) ? a.aic : Infinity, fb = isFinite(b.aic) ? b.aic : Infinity;
      return fa - fb;
    });
    var t1 = '<caption>Tabla 1. Bondad de ajuste, de menor a mayor AIC</caption><thead><tr><th>Distribución</th>' +
      '<th class="num">AD</th><th class="num">p</th><th class="num">AIC</th><th>Ajuste al ' + Math.round(100 * r.alpha) + ' %</th></tr></thead><tbody>';
    rows.forEach(function (c) {
      var isBest = c.id === r.best;
      if (!c.ad) {
        t1 += '<tr><td>' + esc(c.name) + '</td><td class="num">-</td><td class="num">-</td><td class="num">-</td><td>' + esc(c.reason || '') + '</td></tr>';
        return;
      }
      t1 += '<tr' + (isBest ? ' class="row-strong"' : '') + '><td>' + (isBest ? '<strong>' + esc(c.name) + '</strong>' : esc(c.name)) + '</td>' +
        '<td class="num">' + c.ad.toFixed(3) + '</td><td class="num">' + distP(c) + (c.pMethod === 'simulacion' ? '*' : '') + '</td>' +
        '<td class="num">' + c.aic.toFixed(1) + '</td><td>' + (c.fits ? 'Se ajusta' : 'No se ajusta') + (isBest ? ', mejor ajuste' : '') + '</td></tr>';
    });
    t1 += '</tbody>';
    $('distFitTable').innerHTML = t1 + '<tfoot><tr><td colspan="5" class="table-foot">* Valor p por simulación con ' +
      r.mcSamples + ' muestras del modelo ajustado.</td></tr></tfoot>';
    var t2 = '<caption>Tabla 2. Parámetros estimados</caption><thead><tr><th>Distribución</th><th>Parámetro</th><th class="num">Valor</th></tr></thead><tbody>';
    r.candidates.forEach(function (c) {
      if (!c.params) return;
      c.params.forEach(function (p, i) {
        t2 += '<tr' + (i === 0 ? ' class="group-start"' : '') + '><td>' + (i === 0 ? esc(c.name) : '') + '</td><td>' + esc(p.name) + '</td><td class="num">' + g6(p.value) + '</td></tr>';
      });
    });
    $('distParamTable').innerHTML = t2 + '</tbody>';
    var t3 = '<caption>Tabla 3. Datos</caption><tbody>' +
      '<tr><td>Mediciones</td><td class="num">' + r.n + '</td></tr>' +
      '<tr><td>Media</td><td class="num">' + g6(r.mean) + '</td></tr>' +
      '<tr><td>Desviación estándar</td><td class="num">' + g6(r.sd) + '</td></tr>' +
      '<tr><td>Mínimo / máximo</td><td class="num">' + g6(r.min) + ' / ' + g6(r.max) + '</td></tr>' +
      '<tr><td>Sesgo / curtosis en exceso</td><td class="num">' + (r.skewness === null ? '-' : k2(r.skewness)) + ' / ' + (r.kurtosis === null ? '-' : k2(r.kurtosis)) + '</td></tr>' +
      '</tbody>';
    $('distStatsTable').innerHTML = t3;
    $('resultNotes').innerHTML = '<h3 class="notes-h">Método</h3>' +
      r.notes.map(function (n) { return '<p class="note">' + esc(n) + '</p>'; }).join('');
  }

  function calculate() {
    clearMessages($('resultMsg'));
    var rows = collectRows();
    var specs = readSpecs();
    if (specs.errors.length) {
      $('resultsSection').hidden = false;
      showMessages($('resultMsg'), specs.errors, []);
      $('resultBody').hidden = true;
      resetResultViz();
      state.result = null; state.stamp = null; refreshStale();
      return;
    }
    var opts;
    if (isAttribute()) {
      /* Atributos no usa nada de la caja de especificaciones: no hay
         tolerancia contra la cual comparar una dispersion que no existe. */
      opts = { categories: parseCategories(), rejectCategory: $('rejectCategory').value };
    } else if (isDist()) {
      opts = {};
    } else if (isCapability()) {
      opts = { lsl: specs.values.lsl, usl: specs.values.usl, within: $('withinMethod').value,
               target: $('target').value.trim().replace(',', '.'), conf: parseFloat($('capConf').value) || 0.90,
               lslBoundary: $('lslKind').value === 'bound', uslBoundary: $('uslKind').value === 'bound' };
    } else {
      opts = {
        studyVarMultiplier: Number($('svMultiplier').value),
        lsl: specs.values.lsl, usl: specs.values.usl,
        tolerance: specs.values.tolerance,
        processMean: specs.values.processMean,
        historicalSigma: specs.values.historicalSigma
      };
    }
    // Alfa, interaccion y denominador de F solo existen en el cruzado: sin
    // interaccion estimable no hay nada que probar, agrupar ni elegir.
    if (!isNested() && !isAttribute() && !colStudy()) {
      opts.alpha = Number($('alpha').value);
      opts.interaction = $('interactionMode').value;
      opts.fDenominator = $('fDenominator').value;
    }
    var result;
    try {
      result = activeMethod().engine().compute(rows, opts);
    } catch (e) {
      $('resultsSection').hidden = false;
      showMessages($('resultMsg'), e.details || [e.message], []);
      resetResultViz();
      $('resultBody').hidden = true;
      state.result = null; state.stamp = null; refreshStale();
      return;
    }
    /* F-06 tambien por la via manual: escribir 0/1 en la rejilla no pasa por
       la importacion, y el ANOVA de una variable binaria es igual de vacio.
       Aqui ya no se puede preguntar -- el calculo se pidio -- asi que se
       avisa junto al resultado, que es donde alguien lo va a leer. */
    if (!isAttribute() && !colStudy()) {
      var coded = MSADesign.looksCoded(rows);
      /* Si el usuario ya confirmo que ESTOS datos son mediciones reales, no se
         insiste. La firma incluye los valores, asi que un archivo distinto
         -o los mismos datos editados- vuelve a avisar. */
      if (coded && MSADesign.codedSignature(coded) === state.codedOk) coded = null;
      if (coded) {
        result.warnings = result.warnings.concat([
          'Los datos traen solo ' + coded.levels + ' valores distintos, todos enteros (' +
          coded.values.join(', ') + '), lo que es COMPATIBLE con un pasa / no pasa capturado ' +
          'como número. No quiere decir que lo sea: una medición real de escala corta y unidad ' +
          'entera da el mismo patrón, y los datos no distinguen los dos casos. Si fuera una ' +
          'codificación, este %GRR no significaría nada y el método sería Atributos ' +
          '(concordancia); si son mediciones reales, el aviso sobra y conviene revisar la ' +
          'resolución del instrumento frente a la variación de las piezas.']);
      }
    }

    /* F-07: el intervalo del %GRR. Se calcula fuera de los motores, leyendo su
       tabla ANOVA, asi que ningun motor cambia por esto. Es determinista: la
       semilla sale de los propios cuadrados medios. */
    if (result.model !== 'attribute' && result.model !== 'capability' && result.model !== 'distribution') {
      result.interval = MSAInterval.forResult(result, { conf: readConfLevel() });
      /* El intervalo NO clasifica. Lo unico que aporta ademas del rango es una
         advertencia cuando cruza un limite de evaluacion, para que nadie lea
         una clasificacion puntual fronteriza como si fuera holgada. La
         advertencia se calcula sobre %StudyVar; %Contribution es la misma
         razon en otra escala, asi que cruzar 10/30 y cruzar 1/9 es el mismo
         hecho y no hace falta comprobarlo dos veces. */
      result.intervalCross = result.interval && !result.inconclusive
        ? MSAInterval.crossings(result.interval.studyVar, null, result.interval.conf) : null;
    }

    /* Fase 1: revision de residuos. Diagnostico, no dictamen: solo se suman
       a los avisos los que piden revisar la captura (mediciones atipicas);
       lo demas va a las notas. */
    if (result.model !== 'attribute' && result.residuals) {
      result.residualDiagnosis = MSANormality.diagnoseResiduals(result.residuals,
        { part: isNested() ? 'lote' : 'pieza' });
      result.warnings = result.warnings.concat(result.residualDiagnosis.warnings);
    }

    state.result = result;
    /* El sello se toma DESPUES de calcular y de las mismas fuentes que
       alimentaron el calculo: a partir de aqui, cualquier edicion lo rompe. */
    state.stamp = captureStamp();
    $('resultsSection').hidden = false;
    $('resultBody').hidden = false;
    /* El aviso va con el resultado, que es donde alguien decide. No se
       sustituye a los avisos del motor: se suma a ellos. */
    /* La advertencia de cruce del intervalo NO va aqui: vive en la seccion
       "R&R total", junto al numero al que se refiere. Repetirla arriba la
       convertiria en un segundo dictamen, que es justo lo que F-07 retira. */
    showMessages($('resultMsg'), [], result.warnings.slice());
    /* Los supuestos del metodo van DEBAJO de los avisos y plegados: no
       cambian de un estudio a otro, asi que en amarillo solo saturaban. Hoy
       solo el anidado los publica aparte; el resto de los motores no trae el
       campo y aqui no se pinta nada. */
    if (result.assumptions && result.assumptions.length) {
      $('resultMsg').insertAdjacentHTML('beforeend',
        '<details class="assumptions"><summary>Supuestos del método (' +
        result.assumptions.length + ')</summary><ul>' +
        result.assumptions.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') +
        '</ul></details>');
    }
    /* Cada familia de metodos trae su propia vista de resultados, porque no
       publican la misma forma de respuesta: variables dan componentes de
       varianza, atributos da concordancias. El resto de la pantalla -pasos,
       tarjetas, pestanas, impresion- es el mismo para los dos. */
    if (result.model === 'attribute') {
      renderAttributeSummary(result);
      renderAttributeTables(result);
    } else if (result.model === 'capability') {
      renderCapabilitySummary(result);
      renderCapabilityTables(result);
    } else if (result.model === 'distribution') {
      renderDistSummary(result);
      renderDistTables(result);
    } else {
      renderMsaSummary(result);
      renderTables(result);
    }
    MSACharts.render(result);
    refreshStale();                 // deja el panel y el boton de imprimir en su sitio
    notifyState('result');
  }

  /* Que significa cada tarjeta. Se muestra al pasar el cursor: el numero solo
     no dice contra que se compara ni de donde sale. */
  var VERDICT_HELP = {
    sv: 'Cuánta de la variación del estudio se debe al sistema de medición, en desviación estándar ' +
        '(6 sigma del Gage R&R / 6 sigma total). Criterio AIAG sobre la estimación puntual: menos de ' +
        '10 % aceptable, 10 a 30 % condicional según la aplicación, más de 30 % no aceptable.',
    contrib: 'Qué fracción de la varianza total aporta el sistema de medición. Es aditivo: todas las ' +
        'fuentes suman 100 %, por eso sirve para comparar fuentes entre sí. Es la MISMA razón que el ' +
        '% Study Variation en otra escala: % Contribución = (% Study Variation / 100)² × 100. Bandas: menos ' +
        'de 1 % aceptable, 1 a 9 % condicional según la aplicación, más de 9 % no aceptable.',
    tol: 'Qué parte de la tolerancia ocupa el sistema de medición: (multiplicador × sigma del Gage R&R) ' +
        '/ (USL − LSL). No depende de las piezas que elegiste, pero sí de la tolerancia. Solo se calcula ' +
        'si diste LSL y USL o la tolerancia directa.',
    ndc: 'Cuántos grupos distintos de piezas alcanza a separar el sistema de medición. AIAG pide 5 o más. ' +
        'Si sale bajo con piezas representativas, el problema es el instrumento; si las piezas eran casi ' +
        'idénticas, el problema es la muestra. «No evaluable» significa que la varianza del sistema de ' +
        'medición salió cero o indistinguible de cero: el cociente no se puede calcular, y eso NO quiere ' +
        'decir que separe infinitas categorías.',
    icc: 'Fracción de la varianza total que aporta el producto y no la medición. Wheeler: 0.80 o más es ' +
        'un monitor de primera clase, 0.50 a 0.80 de segunda, 0.20 a 0.50 de tercera. Lectura ' +
        'complementaria al criterio AIAG, no sustituto.'
  };

  /* Umbrales de %Contribucion: son varianzas, no desviaciones, asi que la
     escala es otra. Menos de 1 % aceptable, mas de 9 % no aceptable; son los
     mismos que usa `assess`, escritos una sola vez alli. */
  var CONTRIB_THRESHOLDS = { good: 1, bad: 9 };

  /* Nivel de confianza elegido en pantalla. Entra en la huella (STAMP_FIELDS),
     asi que cambiarlo marca el resultado como desactualizado y obliga a
     recalcular, igual que cambiar alfa o el multiplicador. */
  function readConfLevel() {
    var el = $('confLevel');
    var v = el ? parseFloat(el.value) : NaN;
    return isFinite(v) && v > 0 && v < 1 ? v : MSAInterval.DEFAULT_CONF;
  }

  /* ---------------------------------------------------------------------
   * renderMsaSummary(r) - TODO lo que dice el R&R total, en un solo bloque.
   *
   * Sustituye a tres cajas que antes iban seguidas: las cinco tarjetas de
   * veredicto, el resumen del R&R total y las barras de evaluacion. Entre las
   * tres publicaban el % Study Variation CUATRO veces con el mismo peso, y
   * ponian al mismo nivel cinco indicadores que no responden preguntas del
   * mismo rango. El reparto que queda:
   *
   *   principales   % Study Variation y % Tolerance. Cifra grande, insignia con
   *                 su clasificacion, escala con los limites AIAG, y -donde
   *                 existe- el intervalo dibujado sobre la escala.
   *   de apoyo      %Contribucion, NDC e ICC. Misma informacion, un tercio del
   *                 peso: no son tres decisiones mas.
   *
   * La regla de lectura -quien dictamina y para que sirve el intervalo- se
   * dice UNA vez, en el encabezado del bloque, y por eso ya no aparece
   * repetida en cada indicador ni dentro del rotulo del metodo.
   * ------------------------------------------------------------------- */

  /* ------------------------------------------------------------------------
   * scaleLane(value, level, lo, hi, ticks) - la pista y el carril del intervalo
   *
   * UNA CODIFICACION POR CARRIL. Arriba la pista, que es SOLO el semaforo
   * -relleno, umbrales y nada mas-; debajo el intervalo, en su propio riel
   * alineado a la misma escala 0-100.
   *
   * La estimacion puntual YA NO se marca sobre el relleno. El borde del
   * relleno ES la estimacion puntual, asi que el circulo que se dibujaba
   * encima repetia el mismo dato con tinta negra sobre el unico sitio de la
   * pantalla donde el color significa algo. Sobre el carril si va una marca
   * -el rombo-, y ahi no repite: dice donde cae el punto DENTRO de su
   * intervalo, que es informacion nueva y es lo que ancla el riel a la pista.
   *
   * Los dos van dentro de .eval-scale, que es quien define el 0-100 comun. Si
   * el riel colgara de otro contenedor, cualquier diferencia de ancho lo
   * desalinearia de la pista y el intervalo apuntaria a valores que no son.
   *
   * Los umbrales se reciben ya dibujados porque cada metodo tiene los suyos
   * -10 % y 30 % en variables, 80 % y 90 % en atributos- y el carril es el
   * mismo para todos.
   *
   * EN LOS EXTREMOS EL ROMBO SE PARTE, NO SE MUEVE
   *
   * Un 100 % no es un caso raro: con 10 piezas y ningun desacuerdo es el
   * resultado normal. Ahi la coordenada del punto ES el borde de la pista, y
   * un rombo centrado deja fuera su mitad derecha, tapa el tope del intervalo
   * -que tambien vale 100 %- y hace imposible saber que se esta mirando.
   *
   * Lo que NO se hace es dibujar un 99 % ni correr el marcador hacia dentro:
   * eso seria mentir sobre la coordenada. Lo que se hace es cortar el rombo
   * por su eje y quedarse con la mitad que cabe -misma altura, media anchura-,
   * con el canto recto apoyado en la coordenada exacta y la punta hacia
   * dentro. La silueta visible es la del rombo de siempre.
   *
   * Y el tope que cae en un extremo se dibuja mas alto que el riel, para que
   * asome por encima y por debajo del marcador cuando los dos comparten
   * coordenada. Ahi el dibujo dice que hay DOS cosas; cual es cual lo dice el
   * rotulo de `coincidenceLabel`.
   * ----------------------------------------------------------------------*/
  function scaleLane(value, level, lo, hi, ticks, conf) {
    var v = Math.max(0, Math.min(100, value));
    var h = '<div class="eval-scale">' +
      '<div class="eval-track">' +
        '<div class="eval-fill ' + level + '" style="width:' + v.toFixed(2) + '%"></div>' +
        ticks +
      '</div>';
    /* Sin intervalo no se dibuja un riel vacio: la fila queda mas corta, que
       es exactamente lo que pasa -no hay incertidumbre publicada que mostrar-. */
    if (lo !== null && lo !== undefined && isFinite(lo) && isFinite(hi)) {
      var a = Math.max(0, Math.min(100, lo)), b = Math.max(0, Math.min(100, hi));
      /* Un tope vale terminal por DONDE CAE, no por si el punto lo acompana:
         asi el caso apretado -punto en 99.5 % y limite en 100 %- tampoco acaba
         con el rombo encima del tope.

         Y cuando el punto SI lo acompana, el tope no se dibuja: el canto recto
         del medio rombo ya es una cara vertical en esa coordenada y hace su
         trabajo. Dos figuras encimadas ahi no se leian como dos cosas, se
         leian como un error. */
      var cap = function (lado, en, junto) {
        return en && junto ? ''
             : '<span class="ci-cap ' + lado + (en ? ' term' : '') + '"></span>';
      };
      var capA = cap('a', a <= 0, v <= 0);
      var capB = cap('b', b >= 100, v >= 100);
      var rotulo = coincidenceLabel(v, a, b, conf);
      var attr = rotulo ? ' title="' + esc(rotulo) + '" aria-label="' + esc(rotulo) +
                          '" role="img"' : '';
      var mark = v >= 100 ? '<div class="ci-mark at-hi"' + attr + '></div>'
               : v <= 0   ? '<div class="ci-mark at-lo"' + attr + '></div>'
               : '<div class="ci-mark" style="left:' + v.toFixed(2) + '%"' + attr + '></div>';
      h += '<div class="ci-rail">' +
        '<div class="ci-line" style="left:' + a.toFixed(2) + '%;width:' +
          Math.max(0, b - a).toFixed(2) + '%">' +
          capA + capB + '</div>' +
        mark +
      '</div>';
    }
    return h + '</div>';
  }

  /* ------------------------------------------------------------------------
   * coincidenceLabel(v, lo, hi, conf) - que dice el marcador cuando el punto y
   * un limite valen lo mismo.
   *
   * Pasa en los extremos: con 10 de 10 piezas concordantes la estimacion es
   * 100 % y el limite superior de Clopper-Pearson tambien. El dibujo ya separa
   * las dos marcas -medio rombo contra tope terminal-, pero dos marcas en la
   * misma coordenada no van a decir POR SI SOLAS cual es cual, por mucho que
   * se afinen a 8 px de alto. Eso lo dice el texto.
   *
   * Va en `aria-label` ademas de en `title` porque el tooltip del navegador no
   * existe para quien no usa el cursor, y esta es la unica pieza de la pantalla
   * donde dos cifras distintas comparten sitio.
   *
   * Devuelve '' cuando no coinciden, que es el caso normal: un marcador que no
   * se confunde con nada no necesita explicarse.
   * ----------------------------------------------------------------------*/
  function coincidenceLabel(v, lo, hi, conf) {
    var cual = Math.abs(v - lo) < 1e-9 ? 'inferior'
             : Math.abs(v - hi) < 1e-9 ? 'superior' : null;
    if (!cual) return '';
    var cifra = v.toFixed(1) + ' %';
    return 'Estimación: ' + cifra + '\n' +
           'Límite ' + cual + ' del ' +
           (conf ? 'IC ' + Math.round(100 * conf) + ' %' : 'intervalo de confianza') +
           ': ' + cifra;
  }

  /** Escala 0-100 con los umbrales AIAG y, en su carril, el intervalo. */
  function evalScale(value, level, iv, conf) {
    return scaleLane(value, level, iv ? iv.lo : null, iv ? iv.hi : null,
                     evalTick(10, 'ok') + evalTick(30, 'warn'), conf);
  }

  /* El icono de ayuda. SVG en linea y no un caracter: escala con el texto,
     toma el color de alrededor y no depende de que fuente tenga el equipo. */
  var INFO_ICON = '<svg class="info-i" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
    '<circle cx="8" cy="8" r="6.75" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M8 7v4.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' +
    '<circle cx="8" cy="4.7" r=".95" fill="currentColor"/></svg>';

  /* Que es el MLS, para el tooltip del metodo. No nombra ningun programa
     comercial: el metodo es de Burdick & Graybill y un implementador no es la
     fuente (ver la cabecera de statusLabel en interval.js). */
  var METHOD_HELP = {
    MLS: 'MLS (Modified Large Sample). Método de Burdick & Graybill (1992) y de Burdick, Borror & ' +
         'Montgomery (2005) para intervalos de razones de varianza. Cuando la cuadrática no tiene ' +
         'solución real se usa la aproximación de Satterthwaite. No interviene en la clasificación.',
    Satterthwaite: 'Aproximación de Satterthwaite, la alternativa publicada del MLS. Se usa cuando ' +
         'la cuadrática del MLS no tiene solución real. No interviene en la clasificación.',
    GPQ: 'GPQ (generalized pivotal quantity), inferencia generalizada de Weerahandi. Implementación ' +
         'propia, sin trazar contra una fórmula publicada: se conserva como segunda opinión ' +
         'independiente. No interviene en la clasificación.'
  };

  /** Un indicador principal: cifra, insignia, escala y su linea de lectura. */
  function leadBlock(o) {
    var h = '<div class="lead' + (o.wide ? ' lead-wide' : '') + '">' +
      '<div class="lead-head"><span class="lead-k"' +
        (o.help ? ' title="' + esc(o.k + ': ' + o.help) + '"' : '') + '>' + esc(o.k) + '</span>' +
      (o.tag ? '<span class="lead-t t ' + o.tag.level + '"><span class="lead-t-pre">Resultado puntual: </span>' +
               esc(o.tag.short) + '</span>' : '') +
      '</div>' +
      '<div class="lead-v">' + esc(o.value) + '</div>' +
      (o.scale ? '<div class="lead-scale">' + o.scale + '</div>' : '') +
      (o.foot ? '<p class="lead-foot">' + o.foot + '</p>' : '');
    if (o.interp) h += '<p class="interp">' + esc(o.interp) + '</p>';
    return h + '</div>';
  }

  /* La insignia dice SOLO la categoria. Los limites ya estan bajo la escala,
     dos centimetros mas abajo, asi que repetirlos dentro de la pastilla la
     alarga sin decir nada nuevo, y la etiqueta larga de `assess` lleva ademas
     la coletilla "segun la aplicacion", que es una condicion de lectura y no
     el nombre de la categoria.

     Se traduce por NIVEL y no recortando la cadena: las bandas AIAG de las
     dos cifras principales son las mismas tres, y depender de donde cae un
     parentesis convierte un cambio de redaccion en un cambio de interfaz.
     Los indicadores de apoyo no entran aqui -- su etiqueta ya es corta y dice
     otra cosa (NDC = 4, primera clase) --, asi que conservan la suya recortada
     por el parentesis, que ahi si es el limite entre nombre y umbral. */
  var BAND_SHORT = { ok: 'Aceptable', warn: 'Condicional', bad: 'No aceptable' };

  function bandTag(t) {
    if (!t) return null;
    return { level: t.level, short: BAND_SHORT[t.level] || String(t.label).split('(')[0].trim() };
  }

  function shortTag(t) {
    if (!t) return null;
    return { level: t.level, short: String(t.label).split('(')[0].trim() };
  }

  /* La banda concreta en la que cae %Contribucion, para el pie del indicador
     de apoyo. Las fronteras son las mismas 1 % y 9 % de `assess()`. */
  function contribBandText(t) {
    if (!t) return '';
    return 'Banda: ' + (t.level === 'ok' ? 'menor que 1%' : t.level === 'warn' ? '1% a 9%' : 'mayor que 9%');
  }

  /* NDC solo tiene dos categorias -- alcanza el minimo de 5 piezas distintas
     o no --, a diferencia de las tres bandas AIAG del resto de indicadores. */
  var NDC_SHORT = { ok: 'Adecuado', bad: 'Insuficiente' };
  function ndcTag(t) {
    if (!t) return null;
    return { level: t.level, short: NDC_SHORT[t.level] || String(t.label).split('(')[0].trim() };
  }

  function renderMsaSummary(r) {
    var box = $('msaSummary');
    if (!box) return;
    if (!r.metrics || r.model === 'attribute') { box.hidden = true; return; }

    /* Sobre datos degenerados no se pinta una escala. Un 0.00 % en verde con
       la leyenda "bueno" es la lectura mas enganosa que puede dar la pantalla
       cuando lo que hay detras es un estudio sin informacion. */
    if (r.inconclusive) {
      box.innerHTML = '<div class="msg warn" style="margin:0">' +
        '<strong>Estudio no concluyente.</strong> Los datos no contienen información suficiente ' +
        'para estimar la repetibilidad: las ' + r.design.n + ' mediciones son el mismo valor. ' +
        'No se emite veredicto.</div>';
      box.hidden = false;
      return;
    }

    var a = r.assessment, iv = r.interval, m = r.metrics, h = [];

    h.push('<div class="card">' +
      '<div class="card-head"><h3 class="card-title">Evaluación del sistema de medición</h3>' +
      '<p class="card-rule">La clasificación utiliza la estimación puntual. El intervalo muestra ' +
      'su incertidumbre.</p></div>');

    /* --- % Study Variation, el indicador que dictamina ------------------- */
    var sv = m.pctStudyVar;
    var svLevel = sv <= 10 ? 'ok' : sv <= 30 ? 'warn' : 'bad';
    var svIv = iv && iv.studyVar && iv.studyVar.lo !== null ? iv.studyVar : null;
    /* El intervalo y su metodo van en la MISMA linea, debajo de la escala: el
       metodo es una propiedad del intervalo, y en su propia linea se leia como
       una nota suelta. El nombre corto va en pantalla y la referencia completa
       en el tooltip. */
    var foot;
    if (svIv) {
      foot = 'IC ' + Math.round(100 * iv.conf) + ' %: ' + svIv.lo.toFixed(2) + ' % a ' +
             svIv.hi.toFixed(2) + ' %' +
             '<span class="ci-method" title="' + esc(METHOD_HELP[iv.method] || '') + '">' +
             INFO_ICON + esc(iv.method) + '</span>';
    } else {
      foot = 'Sin intervalo: este estudio no permite calcularlo.';
    }
    h.push(leadBlock({
      k: '% Study Variation (GRR)', value: sv.toFixed(2) + ' %',
      tag: bandTag(a.studyVar), help: VERDICT_HELP.sv,
      scale: evalScale(sv, svLevel, svIv, iv && iv.conf), foot: foot,
      interp: r.intervalCross ? r.intervalCross.label : null
    }));

    /* --- % Tolerance, cuando hay especificacion -------------------------- */
    if (m.pctTolerance !== null) {
      var pt = m.pctTolerance;
      var ptLevel = pt <= 10 ? 'ok' : pt <= 30 ? 'warn' : 'bad';
      h.push(leadBlock({
        k: '% Tolerance (P/T)' + (r.toleranceInfo && r.toleranceInfo.oneSided ? ', unilateral' : ''),
        value: pt.toFixed(2) + ' %', tag: bandTag(a.tolerance), help: VERDICT_HELP.tol,
        scale: evalScale(pt, ptLevel, null),
        /* NO lleva intervalo, y el motivo se dice en terminos del lector: no
           que falte una referencia -eso es una nota de desarrollo, y vive en
           la cabecera de interval.js-, sino que el de arriba no le sirve. */
        foot: 'El intervalo mostrado para % Study Variation no aplica a este indicador.'
      }));
    }
    h.push('</div>');

    /* --- Indicadores complementarios ------------------------------------
       Misma tarjeta que "Evaluacion del sistema de medicion": el titulo va
       DENTRO, en su propio card-head, no como rotulo suelto encima. */
    h.push('<div class="card support-card">' +
      '<div class="card-head"><h3 class="card-title">Indicadores complementarios</h3></div>' +
      '<div class="support">');
    /* %Contribucion lleva la pastilla corta por banda, igual que las dos de
       arriba: es la MISMA razon en escala de varianza, asi que sus tres
       categorias son las mismas tres palabras. NDC e ICC no: sus etiquetas
       ("NDC = 4", "Monitor de primera clase") dicen otra cosa y son cortas ya. */
    h.push(supportItem('Contribución del Gage R&R', m.pctContribution.toFixed(2) + ' %',
      bandTag(a.contribution), contribBandText(a.contribution), VERDICT_HELP.contrib));
    h.push(supportItem('Categorías distintas (NDC)', r.ndcLabel,
      ndcTag(a.ndc), 'Mínimo recomendado: 5', VERDICT_HELP.ndc));
    h.push(supportItem('ICC (EMP, Wheeler)', r.icc.toFixed(3),
      a.emp, 'Lectura complementaria al criterio AIAG', VERDICT_HELP.icc));
    h.push('</div></div>');

    box.innerHTML = h.join('');
    box.hidden = false;
  }

  /* ------------------------------------------------------------------ *
   * Capacidad (fase 2): resumen, tablas y notas
   * ------------------------------------------------------------------ */
  var CAP_HELP = {
    cpk: 'Capacidad con la variación de corto plazo (σ dentro): qué tan bien cabe el proceso en la ' +
         'especificación, contando el descentrado. Supone un proceso estable y datos normales. ' +
         'Criterio de referencia: 1.33 o más Aceptable, 1.00 a menos de 1.33 Condicional, menos de 1.00 No aceptable.',
    ppk: 'Desempeño con la variación total (σ total) de los datos capturados, contando el descentrado. ' +
         'Describe lo que pasó en este periodo; no supone estabilidad.',
    cp: 'Cuántas veces cabe la variación de corto plazo (6 σ dentro) en la tolerancia, sin importar el ' +
        'centrado. Solo existe con los dos límites.',
    pp: 'Lo mismo que Cp, con la variación total (6 σ total).',
    cpm: 'Índice de Taguchi: como Pp, pero mide la dispersión alrededor del valor objetivo y no de la media. ' +
         'Baja si el proceso está descentrado del objetivo.',
    ppkPct: 'Ppk con los percentiles 0.135 %, 50 % y 99.865 % de la distribución de mejor ajuste, en lugar de ' +
         'μ ± 3σ de la normal. Se calcula cuando Anderson-Darling rechaza la normal.'
  };

  var CHART_NAME = { 'I-MR': 'I-MR', 'Xbar-R': 'X-barra y R', 'Xbar-S': 'X-barra y s' };

  function capTag(t, fallback) {
    if (t) return { level: t.level, short: BAND_SHORT[t.level] };
    return fallback ? { level: 'warn', short: fallback } : null;
  }
  function k2(v) { return v === null || v === undefined || !isFinite(v) ? '-' : v.toFixed(2); }
  function ppmFmt(v) { return v === null || v === undefined || !isFinite(v) ? '-' : v === 0 ? '0' : (v < 0.01 ? '< 0.01' : v < 10 ? v.toFixed(2) : Math.round(v).toLocaleString('es-MX')); }

  /* El dictamen: una linea con lo que encontro el estudio y con que criterio
     se juzgo (MSAReport.verdict). Va al final de la tarjeta principal, debajo
     de las cifras, en los cuatro metodos. */
  function verdictHtml(r) {
    var v = MSAReport.verdict(r, { stale: resultIsStale() });
    return v ? '<p class="verdict-line"><strong>Dictamen.</strong> ' + esc(v) + '</p>' : '';
  }

  /* Capacidad. Bajo las tarjetas solo va el criterio de sus etiquetas. El
     motivo de "Sin clasificar" ya lo dicen los avisos; lo que describe las
     cartas y la distribucion va bajo esas graficas. */
  function capConditionsHtml(r) {
    if (!r.within) return '';
    return '<div class="conditions"><p><strong>Criterio de referencia.</strong> 1.33 o más, Aceptable; ' +
      '1.00 a menos de 1.33, Condicional; menos de 1.00, No aceptable.</p></div>';
  }
  function capChartNotes(r) {
    var sig = r.charts.location.signals.length + r.charts.dispersion.signals.length;
    var st = $('capStabilityNote'), nm = $('capNormalityNote'), p = r.normality.p;
    if (st) st.innerHTML = '<strong>Estabilidad.</strong> ' + (r.stable
      ? 'Ningún punto queda fuera de los límites de control y no hay rachas de 9 puntos del mismo lado de la línea central.'
      : sig + (sig === 1 ? ' señal' : ' señales') + ': puntos fuera de los límites o rachas de 9 del mismo lado de la línea central.');
    if (nm) nm.innerHTML = '<strong>Normalidad.</strong> ' + (isNaN(p) ? 'No se pudo aplicar la prueba de Anderson-Darling.'
      : 'Anderson-Darling: A² = ' + r.normality.a2.toFixed(3) + ', ' + (p < 0.001 ? 'p < 0.001' : 'p = ' + p.toFixed(3)) +
        (r.normal === false ? '. La prueba rechaza la distribución normal al 5 %.' : '. La prueba no rechaza la distribución normal al 5 %.'));
  }

  function renderCapabilitySummary(r) {
    var box = $('capSummary');
    if (!box) return;
    var h = [], hasSpec = !!r.within;
    var reason = !r.stable ? 'Sin clasificar' : r.normal === false ? 'Sin clasificar' : null;
    h.push('<div class="card">' +
      '<div class="card-head"><h3 class="card-title">Capacidad del proceso</h3>' +
      '</div>');
    if (hasSpec) {
      var ci = r.cpkInterval, pi = r.ppkInterval, I = r.intervals || {};
      var uni = r.spec.oneSided ? ', unilateral' : '';
      var ivText = function (iv) { return iv ? 'Intervalo al ' + Math.round(100 * r.conf) + ' %: ' + k2(iv.lo) + ' a ' + k2(iv.hi) : ''; };
      /* Cp y Pp con el mismo criterio que Cpk y Ppk, solo cuando estos se
         clasifican (proceso estable y normal). */
      var band = function (v, t) {
        if (!t || v === null || !isFinite(v)) return null;
        var L = r.limits || { ok: 1.33, warn: 1 };
        return { level: v >= L.ok ? 'ok' : v >= L.warn ? 'warn' : 'bad' };
      };
      var cpLead = function (name, v, iv, sigmaTxt, t, help) {
        return leadBlock(v === null ? {
          k: name + ' · ' + (name === 'Cp' ? 'corto' : 'largo') + ' plazo', value: '-', help: help,
          foot: 'Solo con LSL y USL.'
        } : {
          k: name + ' · ' + (name === 'Cp' ? 'corto' : 'largo') + ' plazo', value: k2(v), help: help,
          tag: capTag(band(v, t), reason), scale: '',
          foot: [ivText(iv), sigmaTxt].filter(Boolean).join(' · ')
        });
      };
      /* Orden: Cp y Cpk (corto plazo), luego Pp y Ppk (largo plazo). */
      h.push('<div class="cap-leads">');
      h.push(cpLead('Cp', r.within.p, I.cp, 'σ dentro = ' + num(r.sigmaWithin, 4), r.assessment.cpk, CAP_HELP.cp));
      h.push(leadBlock({
        k: 'Cpk · corto plazo' + uni, value: k2(r.within.k), help: CAP_HELP.cpk,
        tag: capTag(r.assessment.cpk, reason), scale: '',
        foot: [ivText(ci), 'σ dentro = ' + num(r.sigmaWithin, 4)].filter(Boolean).join(' · ')
      }));
      h.push(cpLead('Pp', r.overall.p, I.pp, 'σ total = ' + num(r.sigmaOverall, 4), r.assessment.ppk, CAP_HELP.pp));
      h.push(leadBlock({
        k: 'Ppk · largo plazo' + uni, value: k2(r.overall.k), help: CAP_HELP.ppk,
        tag: capTag(r.assessment.ppk, reason), scale: '',
        foot: [ivText(pi), 'σ total = ' + num(r.sigmaOverall, 4)].filter(Boolean).join(' · ')
      }));
      /* Fase 3: datos no normales. Ppk con los percentiles del modelo de
         mejor ajuste, o el aviso de que no hay modelo defendible. */
      var nn = r.nonNormal;
      if (nn) {
        h.push(leadBlock(nn.model ? {
          wide: true,
          k: 'Ppk · percentiles, ' + nn.name, value: k2(nn.ppk), help: CAP_HELP.ppkPct,
          tag: capTag(nn.assessment, !r.stable ? 'Sin clasificar' : null), scale: '',
          foot: 'PPM esperadas con el modelo: ' + ppmFmt(nn.ppm.total)
        } : {
          wide: true,
          k: 'Ppk · percentiles', value: '-', help: CAP_HELP.ppkPct,
          foot: 'Sin modelo defendible: ninguna distribución candidata se ajusta a los datos.'
        }));
      }
      h.push('</div>');
    }
    h.push(capConditionsHtml(r));
    capChartNotes(r);
    if (!hasSpec) {
      h.push('<p class="note" style="margin:6px 0 0">' + (r.spec.lsl !== null || r.spec.usl !== null
        ? 'Los límites capturados son físicos, no de especificación: no hay índices que calcular.'
        : 'Sin LSL ni USL no hay índices: captura al menos un límite de especificación para calcularlos.') + '</p>');
    }
    h.push('</div>');

    h.push('<div class="card support-card">' +
      '<div class="card-head"><h3 class="card-title">Indicadores complementarios</h3></div>' +
      '<div class="support">');
    if (hasSpec && r.within.p !== null) {
      h.push(supportItem('Cp', k2(r.within.p), null, 'σ dentro = ' + num(r.sigmaWithin, 4), CAP_HELP.cp));
      h.push(supportItem('Pp', k2(r.overall.p), null, 'σ total = ' + num(r.sigmaOverall, 4), CAP_HELP.pp));
      if (r.cpm) h.push(supportItem('Cpm', k2(r.cpm.value), null, 'Contra el objetivo ' + r.spec.target, CAP_HELP.cpm));
    } else {
      h.push(supportItem('σ dentro', num(r.sigmaWithin, 4), null, r.meta.chart === 'I-MR' ? 'Rango móvil / 1.128'
        : r.meta.chart === 'Xbar-S' ? 'Desviación promedio / c4' : 'Rango promedio / d2'));
      h.push(supportItem('σ total', num(r.sigmaOverall, 4), null, 'Desviación estándar de los datos'));
    }
    if (hasSpec) {
      h.push(supportItem('PPM observadas', ppmFmt(r.ppmObserved.total), null,
        (r.ppmObserved.countBelow + r.ppmObserved.countAbove) + ' de ' + r.meta.n + ' fuera de especificación'));
    }
    h.push(supportItem('Normalidad (AD)', isNaN(r.normality.p) ? '-' : r.normality.p < 0.001 ? 'p < 0.001' : 'p = ' + r.normality.p.toFixed(3),
      r.normal === false ? { level: 'warn', short: 'No normal' } : null,
      'Anderson-Darling sobre las ' + r.meta.n + ' mediciones'));
    h.push('</div></div>');
    box.innerHTML = h.join('');
    box.hidden = false;
  }

  function renderCapabilityTables(r) {
    var lsl = r.spec.lsl, usl = r.spec.usl;
    var pc = Math.round(100 * (r.conf || 0.9));
    var iv = function (x) { return x ? k2(x.lo) + ' a ' + k2(x.hi) : '-'; };
    var t1 = '<caption>Tabla 1. Índices de capacidad, con intervalo al ' + pc + ' %</caption><thead><tr><th>Índice</th>' +
      '<th class="num">Corto plazo</th><th class="num">Intervalo</th><th class="num">Largo plazo</th><th class="num">Intervalo</th></tr></thead><tbody>';
    if (r.within) {
      var I = r.intervals || {};
      t1 += '<tr><td>Cp / Pp</td><td class="num">' + k2(r.within.p) + '</td><td class="num">' + iv(I.cp) + '</td><td class="num">' +
              k2(r.overall.p) + '</td><td class="num">' + iv(I.pp) + '</td></tr>' +
            '<tr><td>CPL / PPL</td><td class="num">' + k2(r.within.lower) + '</td><td class="num">-</td><td class="num">' + k2(r.overall.lower) + '</td><td class="num">-</td></tr>' +
            '<tr><td>CPU / PPU</td><td class="num">' + k2(r.within.upper) + '</td><td class="num">-</td><td class="num">' + k2(r.overall.upper) + '</td><td class="num">-</td></tr>' +
            '<tr><td><strong>Cpk / Ppk</strong></td><td class="num"><strong>' + k2(r.within.k) + '</strong></td><td class="num">' + iv(I.cpk) +
              '</td><td class="num"><strong>' + k2(r.overall.k) + '</strong></td><td class="num">' + iv(I.ppk) + '</td></tr>';
      if (r.cpm) t1 += '<tr><td>Cpm (objetivo ' + esc(String(r.spec.target)) + ')</td><td class="num">-</td><td class="num">-</td><td class="num">' +
              k2(r.cpm.value) + '</td><td class="num">' + iv(r.cpm.interval) + '</td></tr>';
      if (r.nonNormal && r.nonNormal.model) {
        var nn = r.nonNormal;
        t1 += '<tr class="group-start"><td>Pp, percentiles (' + esc(nn.name) + ')</td><td class="num">-</td><td class="num">-</td><td class="num">' +
                k2(nn.pp) + '</td><td class="num">-</td></tr>' +
              '<tr><td>PPL / PPU, percentiles</td><td class="num">-</td><td class="num">-</td><td class="num">' +
                k2(nn.ppl) + ' / ' + k2(nn.ppu) + '</td><td class="num">-</td></tr>' +
              '<tr><td><strong>Ppk, percentiles</strong></td><td class="num">-</td><td class="num">-</td><td class="num"><strong>' +
                k2(nn.ppk) + '</strong></td><td class="num">-</td></tr>';
      }
    } else {
      t1 += '<tr><td colspan="5">Sin límites de especificación no se calculan índices.</td></tr>';
    }
    t1 += '</tbody>';
    $('capIndexTable').innerHTML = t1;

    var t2 = '<caption>Tabla 2. Partes por millón fuera de especificación</caption><thead><tr><th></th>' +
      '<th class="num">Observadas</th><th class="num">Esperadas, corto plazo</th><th class="num">Esperadas, largo plazo</th>' +
      (r.nonNormal && r.nonNormal.model ? '<th class="num">Esperadas, ' + esc(r.nonNormal.name) + '</th>' : '') + '</tr></thead><tbody>';
    if (r.within) {
      [['Debajo de LSL', 'below', lsl !== null && !r.bound.lower], ['Arriba de USL', 'above', usl !== null && !r.bound.upper], ['Total', 'total', true]]
        .forEach(function (row) {
          if (!row[2]) return;
          t2 += '<tr><td>' + row[0] + '</td><td class="num">' + ppmFmt(r.ppmObserved[row[1]]) + '</td><td class="num">' +
                ppmFmt(r.ppmWithin[row[1]]) + '</td><td class="num">' + ppmFmt(r.ppmOverall[row[1]]) + '</td>' +
                (r.nonNormal && r.nonNormal.model ? '<td class="num">' + ppmFmt(r.nonNormal.ppm[row[1]]) + '</td>' : '') + '</tr>';
        });
    } else {
      t2 += '<tr><td colspan="4">Sin especificación no hay partes fuera de ella que contar.</td></tr>';
    }
    t2 += '</tbody>';
    $('capPpmTable').innerHTML = t2;

    var m = r.moments;
    var t3 = '<caption>Tabla 3. Datos del proceso</caption><tbody>' +
      '<tr><td>Mediciones</td><td class="num">' + r.meta.n + (r.meta.size === 1 ? ' individuales' :
        ' (' + r.meta.subgroups + ' subgrupos de ' + r.meta.size + ')') + '</td></tr>' +
      '<tr><td>Media</td><td class="num">' + num(r.mean, 6) + '</td></tr>' +
      '<tr><td>σ dentro</td><td class="num">' + num(r.sigmaWithin, 6) + '</td></tr>' +
      '<tr><td>σ total</td><td class="num">' + num(r.sigmaOverall, 6) + '</td></tr>' +
      '<tr><td>LSL / USL</td><td class="num">' + (lsl === null ? '-' : lsl + (r.bound.lower ? ' (físico)' : '')) + ' / ' +
        (usl === null ? '-' : usl + (r.bound.upper ? ' (físico)' : '')) + '</td></tr>' +
      (r.spec.target !== null ? '<tr><td>Valor objetivo</td><td class="num">' + r.spec.target + '</td></tr>' : '') +
      '<tr><td>Sesgo / curtosis en exceso</td><td class="num">' + k2(m.skewness) + ' / ' + k2(m.kurtosis) + '</td></tr>' +
      '<tr><td>Anderson-Darling</td><td class="num">A² = ' + (isNaN(r.normality.a2) ? '-' : r.normality.a2.toFixed(3)) +
        (isNaN(r.normality.p) ? '' : r.normality.p < 0.001 ? ', p < 0.001' : ', p = ' + r.normality.p.toFixed(3)) + '</td></tr>' +
      '<tr><td>Carta de control</td><td class="num">' + CHART_NAME[r.meta.chart] + ', ' +
        (r.stable ? 'sin señales' : (r.charts.location.signals.length + r.charts.dispersion.signals.length) + ' señales') + '</td></tr>' +
      '</tbody>';
    $('capStatsTable').innerHTML = t3;
    /* En papel la especificación y el objetivo ya van en el encabezado. */
    $('capStatsPrint').innerHTML = t3.replace(/<tr><td>LSL \/ USL<\/td>.*?<\/tr>/, '')
                                     .replace(/<tr><td>Valor objetivo<\/td>.*?<\/tr>/, '');
    var ob = r.ppmObserved;
    $('capPpmNote').textContent = ob ? 'Observadas: ' + (ob.countBelow + ob.countAbove) + ' de ' + r.meta.n +
      ' mediciones fuera de especificación. Esperadas: área de la normal fuera de los límites, con σ dentro y con σ total' +
      (r.nonNormal && r.nonNormal.model ? '; y área del modelo ' + r.nonNormal.name + ' fuera de los límites.' : '.') : '';

    $('resultNotes').innerHTML = '<h3 class="notes-h">Método</h3>' +
      r.notes.map(function (n) { return '<p class="note">' + esc(n) + '</p>'; }).join('');
    var loc = $('capLocTitle'), dis = $('capDisTitle');
    if (loc) loc.textContent = r.meta.chart === 'I-MR' ? 'Carta de individuales (I)' : 'Carta X-barra';
    if (dis) dis.textContent = r.meta.chart === 'I-MR' ? 'Carta de rango móvil (MR)'
                             : r.meta.chart === 'Xbar-S' ? 'Carta s' : 'Carta R';
  }

  /** `tag` llega ya reducido a {level, short}, o como assessment crudo. */
  function supportItem(k, v, tag, sub, help) {
    var t = tag && tag.short ? tag : shortTag(tag);
    return '<div class="support-item"' + (help ? ' title="' + esc(k + ': ' + help) + '"' : '') + '>' +
      '<div class="k">' + esc(k) + '</div>' +
      '<div class="r"><span class="v">' + esc(v) + '</span>' +
      (t ? '<span class="m t ' + t.level + '">' + esc(t.short) + '</span>' : '') + '</div>' +
      '<div class="s">' + esc(sub) + '</div></div>';
  }

  /* Las tarjetas de veredicto siguen existiendo para ATRIBUTOS, que publica
     otra forma de respuesta -concordancias, no componentes- y para la que la
     rejilla de tarjetas si es la vista correcta. */
  /* Marca de umbral del criterio AIAG: linea punteada con el color de su
     nivel (verde el 10 %, ambar el 30 %) y su rotulo arriba, como en Minitab. */
  function evalTick(pctAt, level) {
    return '<div class="eval-tick ' + level + '" style="left:' + pctAt + '%">' +
      '<span class="eval-tick-label ' + level + '">' + pctAt + ' %</span></div>';
  }

  function num(v, sig) {
    if (v === null || v === undefined || !isFinite(v)) return '-';
    if (v === 0) return '0';
    var a = Math.abs(v);
    if (a < 1e-4 || a >= 1e7) return v.toExponential(3);
    return v.toFixed(Math.max(0, (sig || 6)));
  }
  function pct(v) { return v === null || v === undefined ? '-' : (100 * v).toFixed(2) + ' %'; }
  function pval(v) {
    if (v === null || v === undefined) return '';
    return v < 0.0001 ? '&lt; 0.0001' : v.toFixed(4);
  }

  function renderTables(r) {
    /* ANOVA */
    var h = '<caption>Tabla 1. ' + (r.model === 'nested'
        ? 'ANOVA anidado (piezas dentro de operador)'
        : 'ANOVA de dos factores (' +
          (r.model === 'with-interaction' ? 'con interacción' : 'sin interacción') + ')') + '</caption>' +
      '<thead><tr><th>Fuente</th><th class="num">GL</th><th class="num">SC</th>' +
      '<th class="num">CM</th><th class="num">F</th><th class="num">p</th></tr></thead><tbody>';
    r.anova.forEach(function (row) {
      h += '<tr' + (row.source === 'Total' ? ' class="total"' : '') + '><td>' + esc(row.source) + '</td>' +
        '<td class="num">' + row.df + '</td>' +
        '<td class="num">' + num(row.ss, 6) + '</td>' +
        '<td class="num">' + (row.ms === null ? '' : num(row.ms, 6)) + '</td>' +
        '<td class="num">' + (row.f === null ? '' : row.f.toFixed(3)) + '</td>' +
        '<td class="num">' + pval(row.p) + '</td></tr>';
    });
    h += '</tbody>';
    $('anovaTable').innerHTML = h;
    $('modelNote').textContent = r.modelReason;

    /* Componentes de varianza */
    var t1 = '<caption>Tabla 2. Componentes de varianza</caption><thead><tr><th>Fuente</th>' +
      '<th class="num">Varianza</th><th class="num">% Contribución</th></tr></thead><tbody>';
    r.components.forEach(function (c) {
      t1 += '<tr' + (c.key === 'total' ? ' class="total"' : '') + '>' +
        '<td class="indent-' + c.indent + '">' + esc(c.source) + '</td>' +
        '<td class="num">' + num(c.variance, 8) + '</td>' +
        '<td class="num">' + pct(c.pctContribution) + '</td></tr>';
    });
    t1 += '</tbody>';
    $('varianceTable').innerHTML = t1;

    /* Evaluacion del sistema de medicion */
    var k = r.studyVarMultiplier;
    var showTol = r.tolerance !== null, showProc = r.historicalSigma !== null;
    var t2 = '<caption>Tabla 3. Evaluación del sistema de medición</caption><thead><tr><th>Fuente</th>' +
      '<th class="num">Desv. estándar</th><th class="num">Variación del estudio (' + k + ' s)</th>' +
      '<th class="num">% Study Variation</th>' +
      (showTol ? '<th class="num">% Tolerance' +
         (r.toleranceInfo.oneSided ? '<br><span style="font-weight:400;font-size:11px">(unilateral)</span>' : '') +
         '</th>' : '') +
      (showProc ? '<th class="num">% Proceso</th>' : '') +
      '</tr></thead><tbody>';
    r.components.forEach(function (c) {
      t2 += '<tr' + (c.key === 'total' ? ' class="total"' : '') + '>' +
        '<td class="indent-' + c.indent + '">' + esc(c.key === 'total' ? 'Variación del estudio' : c.source) + '</td>' +
        '<td class="num">' + num(c.stdDev, 8) + '</td>' +
        '<td class="num">' + num(c.studyVar, 8) + '</td>' +
        '<td class="num">' + pct(c.pctStudyVar) + '</td>' +
        (showTol ? '<td class="num">' + pct(c.pctTolerance) + '</td>' : '') +
        (showProc ? '<td class="num">' + pct(c.pctProcess) + '</td>' : '') +
        '</tr>';
    });
    t2 += '</tbody>';
    $('assessTable').innerHTML = t2;

    var notes = [
      'El % Contribución se calcula sobre la varianza y suma 100 %.',
      'El % Study Variation se calcula sobre la desviación estándar y NO suma 100 %.',
      'La variación del estudio es la desviación estándar multiplicada por ' + k + '.',
      r.ndc === null
        ? 'NDC = parte entera de 1.41 × (sigma_pieza / sigma_GageR&R). No evaluable: la varianza ' +
          'del sistema de medición salió cero o indistinguible de cero, y ese cociente no significa ' +
          'nada. No es que el sistema separe infinitas categorías.'
        : 'NDC = parte entera de 1.41 × (sigma_pieza / sigma_GageR&R) = ' +
          r.ndcRaw.toFixed(3) + ' -> ' + r.ndcLabel + '.'
    ];
    /* Escalon observado en los datos. Es un dato del estudio, no un aviso: se
       publica siempre que se pueda medir, y el aviso solo aparece si pasa del
       criterio. Se le llama "observado" y no "resolucion del instrumento" a
       proposito: los datos demuestran con que finura se ANOTARON las lecturas,
       no cuanto resuelve el equipo. */
    var d = r.discrimination;
    if (d) {
      var lim = (100 * d.limit).toFixed(0);
      if (d.step !== null) {
        notes.push('Escalón observado en los datos (resolución aparente) = ' + num(d.step, 8) +
          ', tomado como la ' + d.stepSource + '. Equivale a ' +
          (d.overStudyVar === null ? '-' : (100 * d.overStudyVar).toFixed(2) + ' % de la variación del estudio') +
          (d.overTolerance === null
            ? ' (sin tolerancia capturada, ese segundo criterio no se evalúa)'
            : ' y a ' + (100 * d.overTolerance).toFixed(2) + ' % de la tolerancia') +
          '. La regla de discriminación AIAG pide que no pase del ' + lim + ' % de ninguno de los ' +
          'dos, y basta con rebasar uno para marcarlo. No es la resolución nominal del instrumento: ' +
          'es la finura con que se anotaron estas lecturas. Valores distintos en el estudio: ' +
          d.distinctValues + ' de ' + d.measurements + '.');
      } else {
        notes.push('Escalón observado en los datos: ' + d.stepSource + '. En ' + d.zeroRangeCells +
          ' de las ' + d.cells + ' celdas operador-pieza todas las réplicas dieron la misma lectura, ' +
          'así que ningún escalón se puede deducir de estos datos. Valores distintos en el estudio: ' +
          d.distinctValues + ' de ' + d.measurements + '.');
      }
    }
    if (showTol) {
      var ti = r.toleranceInfo;
      if (ti.oneSided) {
        notes.push('Especificación unilateral (' + ti.mode.replace('unilateral-', '') + '). ' +
          'El % Tolerance compara media dispersión (' + (k / 2) + ' sigma) contra el margen ' +
          ti.label + ' = ' + num(ti.width, 6) + ', con centro del proceso = ' + num(ti.center, 6) +
          (ti.centerFromStudy ? ' (media global del estudio).' : ' (media histórica indicada).'));
      } else {
        notes.push('Tolerancia usada: ' + num(r.tolerance, 6) + ' (' + ti.label + ').');
      }
    }
    if (r.residualDiagnosis) {
      r.residualDiagnosis.notes.forEach(function (n) { notes.push('Residuos. ' + n); });
    }
    $('resultNotes').innerHTML = notes.map(function (n) { return '<p class="note">Nota. ' + esc(n) + '</p>'; }).join('');

    /* ANOVA completo (siempre con interaccion) para auditoria */
    var t3 = '<thead><tr><th>Fuente</th><th class="num">GL</th><th class="num">SC</th><th class="num">CM</th></tr></thead><tbody>';
    r.anovaFull.rows.forEach(function (row) {
      t3 += '<tr' + (row.source === 'Total' ? ' class="total"' : '') + '><td>' + esc(row.source) + '</td>' +
        '<td class="num">' + row.df + '</td><td class="num">' + num(row.ss, 8) + '</td>' +
        '<td class="num">' + (row.ms === null ? '' : num(row.ms, 8)) + '</td></tr>';
    });
    t3 += '</tbody>';
    $('anovaFullTable').innerHTML = t3;
    $('anovaFullNote').textContent = r.model === 'nested'
      ? 'La misma tabla sin las F, para auditar el cálculo:'
      : 'ANOVA completo (siempre con interacción, para auditar el cálculo):';
    var identity = r.anovaFull.identity ||
      'SC_Total = SC_Parte + SC_Operador + SC_Interacción + SC_Repetibilidad';
    $('decompNote').textContent = 'Comprobación de la identidad ' + identity +
      ': error relativo = ' + r.anovaFull.decompositionError.toExponential(2) +
      (r.anovaFull.decompositionError < 1e-9 ? ' (correcto).' : ' (REVISAR).');
  }


  /* ------------------------------------------------------------------ *
   * Resultados del metodo de atributos
   *
   * Es la mitad de la pantalla que NO se comparte con los otros dos metodos,
   * y es asi porque no publican la misma forma de respuesta: alla componentes
   * de varianza, aqui concordancias. El marco -pasos, tarjetas, pestanas,
   * reporte impreso- si es el mismo.
   * ------------------------------------------------------------------ */
  function pc(v) { return v === null || v === undefined || !isFinite(v) ? '-' : v.toFixed(2) + ' %'; }
  function kfmt(v) { return v === null || v === undefined || !isFinite(v) ? '-' : v.toFixed(4); }
  function ci(a) { return '[' + a.ciLow.toFixed(1) + ', ' + a.ciHigh.toFixed(1) + ']'; }

  var ATTR_HELP = {
    within: 'Qué porcentaje de las piezas clasificó igual el evaluador en TODAS sus réplicas. Es la ' +
        'repetibilidad del atributo: mide si se contradice a sí mismo, no si acierta. Se reporta el ' +
        'peor evaluador, no el promedio.',
    between: 'Qué porcentaje de las piezas recibió la MISMA clasificación de todos los evaluadores en ' +
        'todas sus réplicas. Es la reproducibilidad. Sin estándar, es lo máximo que el estudio alcanza ' +
        'a decir.',
    vsStd: 'Qué porcentaje de las piezas clasificaron todos los evaluadores, en todas sus réplicas, ' +
        'igual que el estándar. Coincidir no es acertar: este número es el que de verdad importa.',
    kappa: 'Acuerdo descontando el que se explica por azar. Delata el lote desbalanceado: contestar ' +
        'siempre «pasa» en un lote 90 % bueno acierta el 90 % sin mirar, y kappa lo baja a cero. ' +
        'Criterio: más de 0.75 aceptable, menos de 0.40 no aceptable.',
    effective: 'Porcentaje de piezas que el evaluador clasificó correctamente en todas sus réplicas. ' +
        'AIAG: 90 % o más aceptable, menos de 80 % no aceptable. Se reporta el peor evaluador.',
    miss: 'De todas las decisiones tomadas sobre piezas NO conformes, qué porcentaje dejó pasar. ' +
        'Es el error que llega al cliente, por eso su umbral es el más estricto: 2 %. Se reporta el ' +
        'peor evaluador. Tú eliges en la configuración cuál categoría es el rechazo: de esa ' +
        'elección depende cuál de los dos errores es cuál.',
    falseAlarm: 'De todas las decisiones tomadas sobre piezas conformes, qué porcentaje rechazó. ' +
        'Cuesta scrap y retrabajo, pero no sale de la planta: umbral 5 %. Se reporta el peor ' +
        'evaluador. Tú eliges en la configuración cuál categoría es el rechazo: de esa elección ' +
        'depende cuál de los dos errores es cuál.'
  };

  /* ---------------------------------------------------------------------
   * renderAttributeSummary(r) - el resumen de atributos en UN bloque.
   *
   * Sustituye a las siete tarjetas planas y a las seis barras apiladas. Las
   * siete ponian al mismo nivel cuatro cosas que no responden preguntas del
   * mismo rango -concordancia, exactitud, riesgo de clasificacion y un
   * estadistico complementario-, y las barras obligaban a saltar entre dos
   * mitades para comparar a un evaluador consigo mismo.
   *
   * El reparto que queda, en orden de lectura:
   *
   *   global      Las tres concordancias que dictaminan. Cifra grande,
   *               conteo, intervalo, insignia y escala con los limites.
   *   riesgos     Como se equivoca. Fuga y falsa alarma NO comparten
   *               denominador ni umbral, y el bloque lo dice en cada celda.
   *   complemento Kappa, a un tercio del peso: matiza, no dictamina.
   *   evaluador   Las dos concordancias de cada uno, lado a lado.
   *
   * No calcula nada: toda cifra sale tal cual del motor. El encuadre -que
   * esto evalua el sistema de clasificacion y no a las personas- se dice una
   * vez arriba y se cierra con la nota del final.
   * ------------------------------------------------------------------- */

  /* La insignia dice SOLO la categoria, igual que BAND_SHORT en variables. Se
     traduce por NIVEL y no recortando la cadena del motor: las etiquetas de
     acuerdo, efectividad, fuga y falsa alarma tienen cada una su propio texto
     entre parentesis, asi que cortar por el parentesis daria cuatro
     vocabularios distintos para las mismas tres bandas. */
  var ATTR_BAND_SHORT = { ok: 'Aceptable', warn: 'Condicional', bad: 'No aceptable' };

  function attrTag(t) {
    if (!t) return null;
    return { level: t.level, short: ATTR_BAND_SHORT[t.level] || String(t.label).split('(')[0].trim() };
  }

  /* Marca de 80 % y 90 % para las pistas de concordancia. No reutiliza
     evalTick porque ese rotula "80 %" con espacio fino y aqui la tira de
     cifras va sin el; el resto del dibujo es identico. */
  function attrTick(at, level, withLabel) {
    return '<div class="eval-tick ' + level + '" style="left:' + at + '%">' +
      (withLabel ? '<span class="eval-tick-label ' + level + '">' + at + '%</span>' : '') +
      '</div>';
  }

  /** Pista 0-100 con los umbrales 80/90 y, en su carril, el intervalo. Es el
      MISMO carril que el de variables: comparten `scaleLane` y solo cambian
      los umbrales, porque un intervalo se lee igual mida lo que mida. */
  function attrTrack(value, level, lo, hi, withLabels, conf) {
    return scaleLane(value, level, lo, hi,
                     attrTick(80, 'warn', withLabels) + attrTick(90, 'ok', withLabels), conf);
  }

  /* El rotulo del intervalo lleva la confianza REAL del estudio, no un 95
     escrito a mano: alpha es configurable y el resumen tiene que decir la que
     se uso. */
  function ciText(lo, hi, alpha) {
    if (lo === null || lo === undefined || !isFinite(lo) || !isFinite(hi)) return '';
    return 'IC ' + (100 * (1 - alpha)).toFixed(0) + '%: ' +
           lo.toFixed(1) + '% a ' + hi.toFixed(1) + '%';
  }

  function pcPlain(v) {
    return v === null || v === undefined || !isFinite(v) ? '-' : v.toFixed(2) + '%';
  }

  /** Una de las tres filas principales. */
  function attrLead(o) {
    return '<div class="lead attr-lead">' +
      '<div class="lead-head">' +
        '<span class="lead-n">' + o.n + '</span>' +
        '<span class="lead-k" title="' + esc(o.k + ': ' + o.help) + '">' + esc(o.k) +
          ' ' + INFO_ICON + '</span>' +
        '<span class="lead-q">' + esc(o.q) + '</span>' +
        (o.tag ? '<span class="lead-t t ' + o.tag.level + '">' + esc(o.tag.short) + '</span>' : '') +
      '</div>' +
      '<div class="lead-row">' +
        '<span class="lead-v">' + esc(o.value) + '</span>' +
        (o.count ? '<span class="lead-n2">' + esc(o.count) + '</span>' : '') +
        (o.ci ? '<span class="lead-ci">' + esc(o.ci) + '</span>' : '') +
      '</div>' +
      '<div class="lead-scale">' + o.scale + '</div>' +
      '<p class="lead-foot">' + esc(o.foot) + '</p>' +
    '</div>';
  }

  /** El elemento del arreglo cuyo `key` es minimo o maximo. */
  function pick(list, key, wantMax) {
    var best = null;
    list.forEach(function (e) {
      var v = e[key];
      if (v === null || v === undefined || !isFinite(v)) return;
      if (!best || (wantMax ? v > best[key] : v < best[key])) best = e;
    });
    return best;
  }

  function renderAttributeSummary(r) {
    var m = r.metrics, a = r.assessment, alpha = r.meta.alpha;
    var h = '';

    h += '<div class="card-head">' +
      '<p class="card-title">Evaluación del sistema de clasificación</p>' +
      '<p class="card-rule">Este análisis evalúa el sistema de clasificación, no a las personas. ' +
        'La unidad de evaluación es la pieza. Para contar como concordante, todas las ' +
        'clasificaciones requeridas deben coincidir. Cada estimación puntual va con su IC ' +
        (100 * (1 - alpha)).toFixed(0) + '%.</p>' +
      '<p class="card-rule2">Con una cantidad limitada de piezas, el intervalo de confianza ' +
        'puede ser amplio.</p>' +
    '</div>';

    /* --- Evaluacion global del sistema ---------------------------------- */
    var leads = [];
    if (r.allVsStandard) {
      leads.push({
        k: 'Todos los evaluadores contra el estándar', help: ATTR_HELP.vsStd,
        q: '¿El sistema completo clasifica correctamente?',
        value: pcPlain(m.allVsStandard), tag: attrTag(a.allVsStandard),
        count: r.allVsStandard.matched + ' de ' + r.allVsStandard.inspected + ' piezas',
        ci: ciText(r.allVsStandard.ciLow, r.allVsStandard.ciHigh, alpha),
        scale: attrTrack(m.allVsStandard, a.allVsStandard.level,
                         r.allVsStandard.ciLow, r.allVsStandard.ciHigh, true, 1 - alpha),
        foot: 'En ' + r.allVsStandard.matched + ' de las ' + r.allVsStandard.inspected +
              ' piezas, todos los evaluadores clasificaron de manera consistente y de acuerdo ' +
              'con el estándar.'
      });
    }
    leads.push({
      k: 'Concordancia entre evaluadores', help: ATTR_HELP.between,
      q: '¿Los evaluadores asignan la misma clasificación?',
      value: pcPlain(m.between), tag: attrTag(a.between),
      count: r.betweenAppraisers.matched + ' de ' + r.betweenAppraisers.inspected + ' piezas',
      ci: ciText(r.betweenAppraisers.ciLow, r.betweenAppraisers.ciHigh, alpha),
      scale: attrTrack(m.between, a.between.level,
                       r.betweenAppraisers.ciLow, r.betweenAppraisers.ciHigh, true, 1 - alpha),
      foot: 'Piezas en las que todos los evaluadores dieron la misma clasificación, coincida o no ' +
            'con el estándar.'
    });
    var worstW = pick(r.withinAppraiser, 'pct', false);
    if (worstW) {
      leads.push({
        k: 'Consistencia individual mínima', help: ATTR_HELP.within,
        q: '¿Las clasificaciones se repiten consistentemente?',
        value: pcPlain(worstW.pct), tag: attrTag(a.within),
        count: worstW.matched + ' de ' + worstW.inspected + ' piezas',
        ci: ciText(worstW.ciLow, worstW.ciHigh, alpha),
        scale: attrTrack(worstW.pct, a.within.level, worstW.ciLow, worstW.ciHigh, true, 1 - alpha),
        foot: 'Se muestra el resultado mínimo observado entre los evaluadores. El detalle se ' +
              'presenta en la sección inferior.'
      });
    }
    h += '<div class="blk"><div class="blk-head">' +
      '<span class="blk-k">Evaluación global del sistema</span></div>' +
      leads.map(function (o, i) { o.n = i + 1; return attrLead(o); }).join('') + '</div>';

    /* --- Riesgos de clasificacion ---------------------------------------
     *
     * Solo existe con estandar y escala binaria, que es cuando el motor
     * publica efectividad, fuga y falsa alarma. Sin eso el bloque entero no
     * se dibuja: no hay riesgo a medias. */
    if (r.effectiveness.length) {
      var wEff = pick(r.effectiveness, 'effectiveness', false);
      var wMiss = pick(r.effectiveness, 'missRate', true);
      var wFa = pick(r.effectiveness, 'falseAlarmRate', true);
      var riesgo = function (o) {
        return '<div class="risk-item" title="' + esc(o.k + ': ' + o.help) + '">' +
          '<div class="risk-k">' + esc(o.k) + '</div>' +
          '<div class="risk-r"><span class="risk-v">' + esc(o.value) + '</span>' +
            (o.tag ? '<span class="t ' + o.tag.level + '">' + esc(o.tag.short) + '</span>' : '') +
          '</div>' +
          '<span class="risk-n">' + esc(o.count) + '</span>' +
          (o.ci ? '<span class="risk-ci">' + esc(o.ci) + '</span>' : '') +
          '<p class="risk-s">' + esc(o.desc) +
            '<span class="risk-lim">Límite de la aplicación: ' + esc(o.lim) + '</span></p>' +
        '</div>';
      };
      var celdas = '';
      if (wEff) {
        celdas += riesgo({
          k: 'Efectividad mínima', help: ATTR_HELP.effective, value: pcPlain(wEff.effectiveness),
          tag: attrTag(a.effectiveness),
          count: wEff.correct + ' de ' + wEff.inspected + ' piezas',
          ci: ciText(wEff.effectivenessCiLow, wEff.effectivenessCiHigh, alpha),
          desc: 'Menor porcentaje de piezas clasificadas correcta y consistentemente por un evaluador.',
          lim: MSAAttribute.LIMITS.effective.ok + '%'
        });
      }
      if (wMiss && wMiss.missRate !== null) {
        celdas += riesgo({
          k: 'Fuga máxima', help: ATTR_HELP.miss, value: pcPlain(wMiss.missRate),
          tag: attrTag(a.missRate),
          count: wMiss.missed + ' de ' + wMiss.rejectDecisions + ' decisiones',
          ci: ciText(wMiss.missRateCiLow, wMiss.missRateCiHigh, alpha),
          desc: 'Aceptar una pieza cuyo estándar es "' + r.meta.rejectCategory + '". ' +
                'Mayor tasa individual observada.',
          lim: MSAAttribute.LIMITS.miss.ok + '%'
        });
      }
      if (wFa && wFa.falseAlarmRate !== null) {
        celdas += riesgo({
          k: 'Falsa alarma máxima', help: ATTR_HELP.falseAlarm, value: pcPlain(wFa.falseAlarmRate),
          tag: attrTag(a.falseAlarmRate),
          count: wFa.falseAlarms + ' de ' + wFa.acceptDecisions + ' decisiones',
          ci: ciText(wFa.falseAlarmRateCiLow, wFa.falseAlarmRateCiHigh, alpha),
          desc: 'Rechazar una pieza cuyo estándar es "' + r.meta.acceptCategory + '". ' +
                'Mayor tasa individual observada.',
          lim: MSAAttribute.LIMITS.falseAlarm.ok + '%'
        });
      }
      h += '<div class="blk"><div class="blk-head">' +
        '<span class="blk-k">Riesgos de clasificación</span>' +
        '<span class="blk-q">¿Cómo se equivoca el sistema? La fuga y la falsa alarma representan ' +
          'errores distintos, por lo que utilizan denominadores y límites de evaluación ' +
          'diferentes.</span></div>' +
        '<div class="risk">' + celdas + '</div></div>';
    }

    /* --- Indicador complementario --------------------------------------- */
    if (m.kappa !== null && m.kappa !== undefined && isFinite(m.kappa)) {
      /* La insignia usa el UNICO criterio implementado -adecuado desde 0.75-
         y no nombra bandas intermedias que el resumen no sostiene. El nivel
         de color si viene del motor, que es quien clasifica. */
      var kOk = a.kappa && a.kappa.level === 'ok';
      h += '<div class="blk"><div class="blk-head">' +
        '<span class="blk-k">Indicador complementario</span>' +
        '<span class="blk-q">¿La concordancia supera la esperada por azar?</span></div>' +
        '<div class="comp">' +
          '<span class="comp-k" title="' + esc('Kappa: ' + ATTR_HELP.kappa) + '">Kappa ' +
            esc(m.kappaSource) + ' ' + INFO_ICON + '</span>' +
          '<span class="comp-v">' + esc(kfmt(m.kappa)) + '</span>' +
          (a.kappa ? '<span class="t ' + a.kappa.level + '">' +
            (kOk ? 'Concordancia adecuada' : 'Por debajo del criterio') + '</span>' : '') +
          '<span class="comp-ref">Criterio de referencia: mínimo recomendado ' +
            MSAAttribute.LIMITS.kappa.ok.toFixed(2) + '</span>' +
        '</div>' +
        '<p class="comp-s">Mide la concordancia ' + esc(m.kappaSource) + ' después de considerar ' +
          'la concordancia que podría ocurrir por azar. Complementa los porcentajes de acuerdo y ' +
          'no sustituye su interpretación.</p></div>';
    }

    /* --- Concordancia por evaluador --------------------------------------
     *
     * Las dos concordancias de cada evaluador en la MISMA fila. Apiladas en
     * dos listas obligaban a saltar de una mitad a otra para comparar a una
     * persona consigo misma, que es justo la lectura que pide la seccion. */
    var cols = [];
    if (r.withinAppraiser.length) {
      cols.push({ list: r.withinAppraiser, h: 'Consistencia consigo mismo', help: ATTR_HELP.within,
        d: 'Indica si cada evaluador clasifica la misma pieza de la misma manera en todas las réplicas.' });
    }
    if (r.vsStandard.length) {
      cols.push({ list: r.vsStandard, h: 'Concordancia contra el estándar', help: ATTR_HELP.vsStd,
        d: 'Indica si cada evaluador clasifica las piezas de acuerdo con el valor de referencia.' });
    }
    if (cols.length) {
      var cls = 'who-r cols-' + cols.length;
      h += '<div class="blk"><div class="blk-head">' +
        '<span class="blk-k">Concordancia por evaluador</span>' +
        '<span class="blk-q">¿Dónde se encuentran las diferencias?</span></div>';
      h += '<div class="' + cls + ' who-sub"><span></span>' +
        cols.map(function (c) {
          return '<span class="who-h">' + esc(c.h) + '<span class="who-d">' + esc(c.d) + '</span></span>';
        }).join('') + '</div>';
      h += r.meta.operators.map(function (op) {
        var celdas = cols.map(function (c) {
          var e = null;
          c.list.forEach(function (x) { if (x.operator === op) e = x; });
          if (!e) return '<div class="who-cell"></div>';
          var lvl = e.assessment ? e.assessment.level : 'ok';
          return '<div class="who-cell">' +
            attrTrack(e.pct, lvl, e.ciLow, e.ciHigh, false, 1 - alpha) +
            '<div class="who-val">' + e.pct.toFixed(1) + '%' +
              '<span class="who-ci">' + esc(ciText(e.ciLow, e.ciHigh, alpha)) + '</span></div>' +
          '</div>';
        }).join('');
        return '<div class="' + cls + '"><span class="who-n">' + esc(op) + '</span>' + celdas + '</div>';
      }).join('');
      h += '<p class="note">' + INFO_ICON + '<span>Los resultados por evaluador describen el ' +
        'sistema de clasificación con estas piezas y este estándar, no el desempeño laboral de las personas.' +
        '</span></p></div>';
    }

    $('verdicts').innerHTML = h;
  }

  function renderAttributeTables(r) {
    // Atributos no publica notas del motor: sin esto quedaban las del calculo anterior (R&R o capacidad).
    $('resultNotes').innerHTML = '';
    var rowHtml = function (a, name) {
      return '<tr><td>' + esc(name) + '</td>' +
        '<td class="num">' + a.inspected + '</td>' +
        '<td class="num">' + a.matched + '</td>' +
        '<td class="num">' + pc(a.pct) + '</td>' +
        '<td class="num">' + ci(a) + '</td>' +
        '<td>' + (a.assessment ? '<span class="t ' + a.assessment.level + '">' +
                  esc(a.assessment.label) + '</span>' : '') + '</td></tr>';
    };
    var head = function (cap, first) {
      return '<caption>' + cap + '</caption><thead><tr><th>' + first + '</th>' +
        '<th class="num">Piezas</th><th class="num">Concordantes</th><th class="num">%</th>' +
        '<th class="num">IC 95 %</th><th>Criterio</th></tr></thead><tbody>';
    };

    /* Tabla 1. Dentro del evaluador */
    if (r.withinAppraiser.length) {
      var t1 = head('Tabla 1. Concordancia dentro del evaluador (se repite a sí mismo)', 'Evaluador');
      r.withinAppraiser.forEach(function (a) { t1 += rowHtml(a, a.operator); });
      $('agreeWithinTable').innerHTML = t1 + '</tbody>';
    } else {
      $('agreeWithinTable').innerHTML = '<caption>Tabla 1. Concordancia dentro del evaluador</caption>' +
        '<tbody><tr><td>Con una sola réplica no se puede medir.</td></tr></tbody>';
    }

    /* Tabla 2. Contra el estandar */
    if (r.vsStandard.length) {
      var t2 = head('Tabla 2. Cada evaluador contra el estándar (se repite y además acierta)', 'Evaluador');
      r.vsStandard.forEach(function (a) { t2 += rowHtml(a, a.operator); });
      $('agreeStdTable').innerHTML = t2 + '</tbody>';
    } else {
      $('agreeStdTable').innerHTML = '<caption>Tabla 2. Contra el estándar</caption><tbody><tr><td>' +
        'El estudio no trae estándar: no se puede saber si aciertan, solo si coinciden.' +
        '</td></tr></tbody>';
    }

    /* Tabla 3. Global */
    var t3 = head('Tabla 3. Concordancia global', 'Concordancia');
    t3 += rowHtml(r.betweenAppraisers, 'Entre evaluadores');
    if (r.allVsStandard) t3 += rowHtml(r.allVsStandard, 'Todos contra el estándar');
    $('agreeAllTable').innerHTML = t3 + '</tbody>';

    /* Tabla 4. Los dos errores */
    if (r.effectiveness.length) {
      var t4 = '<caption>Tabla 4. Efectividad y los dos errores de inspección</caption><thead><tr>' +
        '<th>Evaluador</th><th class="num">Efectividad</th><th class="num">Error de fuga</th>' +
        '<th class="num">Falsa alarma</th></tr></thead><tbody>';
      r.effectiveness.forEach(function (e) {
        /* Cada cifra lleva su intervalo y su denominador. El denominador NO es
           adorno: efectividad se cuenta sobre piezas y los dos errores sobre
           decisiones, y de ahi salen tres anchuras distintas. */
        var cellOf = function (v, t, lo, hi, extra) {
          return '<td class="num">' + pc(v) +
            (t ? ' <span class="t ' + t.level + '">' + esc(t.level === 'ok' ? 'ok' :
                 t.level === 'warn' ? 'marginal' : 'malo') + '</span>' : '') +
            (lo === null || lo === undefined ? '' :
              '<br><span class="cell-ci">IC ' + pc(lo) + ' a ' + pc(hi) + '</span>') +
            (extra ? '<br><span class="cell-sub">' + esc(extra) + '</span>' : '') +
            '</td>';
        };
        t4 += '<tr><td>' + esc(e.operator) + '</td>' +
          cellOf(e.effectiveness, e.assessment.effectiveness,
                 e.effectivenessCiLow, e.effectivenessCiHigh,
                 e.correct + ' de ' + e.inspected + ' piezas') +
          cellOf(e.missRate, e.assessment.missRate,
                 e.missRateCiLow, e.missRateCiHigh,
                 e.missed + ' de ' + e.rejectDecisions + ' decisiones') +
          cellOf(e.falseAlarmRate, e.assessment.falseAlarmRate,
                 e.falseAlarmRateCiLow, e.falseAlarmRateCiHigh,
                 e.falseAlarms + ' de ' + e.acceptDecisions + ' decisiones') +
          '</tr>';
      });
      $('errorRateTable').innerHTML = t4 + '</tbody>';
      $('agreeNote').innerHTML = 'Nota. Una pieza cuenta como concordante solo si TODAS las ' +
        'clasificaciones coinciden: dos aciertos y un fallo valen cero, no dos tercios. ' +
        'Rechazo = "' + esc(r.meta.rejectCategory) + '", conforme = "' + esc(r.meta.acceptCategory) +
        '". Los umbrales de fuga (2 %) y falsa alarma (5 %) son distintos a propósito: dejar pasar ' +
        'una pieza mala llega al cliente; rechazar una buena se queda en la planta. ' +
        'Los intervalos son de Clopper-Pearson al ' + Math.round(100 * (1 - r.meta.alpha)) +
        ' %. Atención a su anchura: la efectividad se cuenta sobre PIEZAS, que son ' +
        'independientes, y los dos errores sobre DECISIONES, que no lo son (las réplicas de ' +
        'un evaluador sobre la misma pieza están correlacionadas), así que esos dos ' +
        'intervalos salen más estrechos que la incertidumbre real.';
    } else {
      $('errorRateTable').innerHTML = '';
      $('agreeNote').innerHTML = 'Nota. Una pieza cuenta como concordante solo si TODAS las ' +
        'clasificaciones coinciden. La efectividad, el error de fuga y la falsa alarma necesitan ' +
        'estándar y escala binaria; por eso no aparecen aquí.';
    }

    renderKappaTables(r);
  }

  function kappaRow(name, e) {
    if (!e || e.kappa === null || e.kappa === undefined) {
      return '<tr><td>' + esc(name) + '</td><td class="num">-</td><td class="num">-</td>' +
             '<td class="num">-</td><td class="num">-</td><td></td></tr>';
    }
    return '<tr><td>' + esc(name) + '</td>' +
      '<td class="num">' + kfmt(e.kappa) + '</td>' +
      '<td class="num">' + kfmt(e.se) + '</td>' +
      '<td class="num">' + (e.z === null ? '-' : e.z.toFixed(3)) + '</td>' +
      '<td class="num">' + pval(e.p) + '</td>' +
      '<td>' + (e.level ? '<span class="t ' + e.level + '">' +
        esc(e.level === 'ok' ? 'buen acuerdo' : e.level === 'warn' ? 'marginal' : 'pobre') +
        '</span>' : '') + '</td></tr>';
  }

  function renderKappaTables(r) {
    var head = function (cap, first) {
      return '<caption>' + cap + '</caption><thead><tr><th>' + first + '</th>' +
        '<th class="num">Kappa</th><th class="num">Error estándar</th><th class="num">z</th>' +
        '<th class="num">p</th><th>Criterio</th></tr></thead><tbody>';
    };

    if (r.kappaVsStandard.length) {
      var t1 = head('Tabla 5. Kappa de Cohen contra el estándar', 'Evaluador');
      r.kappaVsStandard.forEach(function (k) {
        t1 += kappaRow(k.operator, k.overall);
        k.byCategory.forEach(function (c) {
          t1 += kappaRow('    ' + k.operator + ' - ' + c.category, c);
        });
      });
      if (r.kappaAllVsStandard) t1 += kappaRow('Todos los evaluadores', r.kappaAllVsStandard.overall);
      $('kappaStdTable').innerHTML = t1 + '</tbody>';
    } else {
      $('kappaStdTable').innerHTML = '<caption>Tabla 5. Kappa contra el estándar</caption><tbody>' +
        '<tr><td>El estudio no trae estándar.</td></tr></tbody>';
    }

    if (r.kappaBetween) {
      var t2 = head('Tabla 6. Kappa de Fleiss entre evaluadores', 'Categoría');
      t2 += kappaRow('Global', r.kappaBetween.overall);
      r.kappaBetween.byCategory.forEach(function (c) { t2 += kappaRow(c.category, c); });
      $('kappaBetweenTable').innerHTML = t2 + '</tbody>';
    } else {
      $('kappaBetweenTable').innerHTML = '<caption>Tabla 6. Kappa entre evaluadores</caption><tbody>' +
        '<tr><td>Con un solo evaluador no hay acuerdo entre evaluadores que medir.</td></tr></tbody>';
    }

    $('kappaNote').innerHTML = 'Nota. Kappa mide el acuerdo que queda después de descontar el que se ' +
      'explica por azar: 1 es acuerdo perfecto, 0 es el que daría contestar al azar, y negativo es ' +
      'peor que el azar. El error estándar y el valor p son los de la hipótesis nula kappa = 0, es ' +
      'decir «no hay más acuerdo del que da la casualidad». Contra el estándar se usa kappa de Cohen ' +
      '(dos juicios por decisión: el del evaluador y la verdad); entre evaluadores, kappa de Fleiss, ' +
      'que admite varios jueces por pieza.';
  }

  /* ------------------------------------------------------------------ *
   * Mensajes
   * ------------------------------------------------------------------ */
  function clearMessages(host) { host.innerHTML = ''; }
  function showMessages(host, errors, warnings) {
    var h = '';
    if (errors && errors.length) {
      h += '<div class="msg err"><strong>No se puede calcular:</strong><ul>' +
        errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
    }
    if (warnings && warnings.length) {
      /* Los avisos de la configuracion cuentan lo que acaba de pasar (metodo
         cambiado, archivo importado, ejemplo cargado): se leen y se cierran.
         Los del resultado describen el estudio y se quedan con el. */
      var closable = host.id === 'configMsg';
      h += '<div class="msg warn' + (closable ? ' closable' : '') + '"><strong>' +
        (warnings.length === 1 ? 'Aviso' : 'Avisos (' + warnings.length + ')') + ':</strong><ul>' +
        warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' +
        (closable ? '<button type="button" class="msg-ok">Entendido</button>' : '') + '</div>';
    }
    host.innerHTML = h;
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('.msg-ok');
    if (!b) return;
    var box = b.closest('.msg');
    if (box) box.parentNode.removeChild(box);
  });

  /* ------------------------------------------------------------------ *
   * Importar / exportar
   * ------------------------------------------------------------------ */
  /* Exportar CSV: la tabla de mediciones del estudio, nada mas. Una fila por
     medicion, en el mismo orden en que se captura. Sin lineas de comentario ni
     parametros: el archivo se abre en Excel como una tabla limpia y esta misma
     pagina lo vuelve a importar. */
  function exportCSV() {
    var vals = readValues();
    /* La columna de estandar solo aparece en atributos, y solo si el estudio
       lo trae: una columna vacia en todos los renglones es una columna que
       alguien va a tener que explicar. El resto del formato no cambia, asi
       que un archivo de variables se sigue leyendo igual que siempre. */
    var std = isAttribute() ? readStandard() : {};
    var withStd = Object.keys(std).length > 0;
    var lines = ['operador,pieza,replica,' + (isAttribute() ? 'clasificacion' : 'medicion') +
                 (withStd ? ',estandar' : '')];
    state.operators.forEach(function (op, oi) {
      partsOfOperator(oi).forEach(function (pt) {
        for (var k = 0; k < state.replicates; k++) {
          var cells = [csvCell(op), csvCell(pt), k + 1,
                       csvCell((vals[op + '\u0000' + pt + '\u0000' + k] || '').trim())];
          if (withStd) cells.push(csvCell(std[pt] || ''));
          lines.push(cells.join(','));
        }
      });
    });
    download(studyFileName('csv'), lines.join('\n'), 'text/csv');
  }

  function csvCell(s) {
    s = String(s);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function importFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var text = String(reader.result);
      // Se limpia ANTES de cargar: loadPayload deja sus propios avisos (el
      // diseño que trae el archivo, por ejemplo) y borrarlos después los
      // hacia invisibles.
      clearMessages($('configMsg'));
      try {
        if (/^\s*\{/.test(text)) loadPayload(JSON.parse(text));
        else loadCSV(text);
      } catch (e) {
        showMessages($('configMsg'), ['No se pudo leer el archivo: ' + e.message], []);
      }
    };
    reader.readAsText(file);
  }

  function loadCSV(text) {
    var all = text.replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim(); });
    // Se ignoran las líneas que empiezan con # : no las escribe esta página,
    // pero varias herramientas las usan como encabezado de comentario.
    var lines = all.filter(function (l) { return l.charAt(0) !== '#'; });
    if (!lines.length) throw new Error('el archivo no tiene filas de datos');
    // Tabulador: un .txt guardado desde Excel como "texto delimitado".
    var sep = /\t/.test(lines[0]) ? '\t'
      : (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';
    var head = splitCSV(lines[0], sep).map(function (s) { return s.trim().toLowerCase(); });
    var iOp = idxOf(head, ['operador', 'operator']);
    var iPt = idxOf(head, ['pieza', 'parte', 'part', 'subgrupo', 'subgroup']);
    var iVal = idxOf(head, ['medicion', 'medición', 'valor', 'value', 'measurement',
                            'clasificacion', 'clasificación', 'categoria', 'categoría', 'rating']);
    var iStd = idxOf(head, ['estandar', 'estándar', 'standard', 'referencia', 'reference', 'verdad']);
    var iRep = idxOf(head, ['replica', 'réplica', 'replicate', 'repeticion', 'repetición']);
    /* Capacidad no tiene operadores: basta subgrupo (o pieza) y medicion. */
    /* Una sola columna de mediciones, sin subgrupo: se reparte con el tamano
       de subgrupo elegido, como la captura en una columna de JASP. */
    if (colStudy() && iPt < 0 && iVal >= 0) {
      loadCapabilityColumn(lines.slice(1).map(function (l) { return splitCSV(l, sep)[iVal]; }), 'importada');
      return;
    }
    var noOp = iOp < 0 && colStudy();
    if ((iOp < 0 && !noOp) || iPt < 0 || iVal < 0) {
      throw new Error('se esperan columnas operador, pieza y medición o clasificación ' +
                      '(encabezado leído: ' + head.join(', ') + ')');
    }
    var rows = lines.slice(1).map(function (l) {
      var c = splitCSV(l, sep);
      var row = { operator: noOp ? 'Proceso' : (c[iOp] || '').trim(), part: (c[iPt] || '').trim(),
                  value: (c[iVal] || '').trim() };
      // La columna replica ya no se ignora: si viene, manda sobre el orden de
      // las filas, asi que un archivo desordenado se recompone igual.
      if (iRep >= 0) {
        var rep = parseInt((c[iRep] || '').trim(), 10);
        if (isFinite(rep) && rep > 0) row.replicate = rep;
      }
      if (iStd >= 0 && (c[iStd] || '').trim()) row.standard = (c[iStd] || '').trim();
      return row;
    }).filter(function (r) { return r.operator && r.part; });
    loadPayload({ data: rows });
  }

  function idxOf(head, names) {
    for (var i = 0; i < names.length; i++) {
      var k = head.indexOf(names[i]);
      if (k >= 0) return k;
    }
    return -1;
  }

  function splitCSV(line, sep) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === sep) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }

  /* Antes de mirar el diseño hay que mirar el TIPO de dato: si las mediciones
     no son números, no es un estudio de variables por mucho que las piezas se
     repartan como cruzado. Se pide mayoría clara para no confundir un archivo
     numérico con dos celdas mal escritas. */
  function looksCategorical(rows) {
    var n = 0, text = 0;
    rows.forEach(function (r) {
      var v = String(r.value === undefined || r.value === null ? '' : r.value).trim();
      if (!v) return;
      n++;
      if (!isFinite(Number(v.replace(',', '.')))) text++;
    });
    return n > 0 && text / n > 0.8;
  }

  /* extraNotes: avisos de quien llama, que salen antes que los del archivo
     (pegar un bloque dice de donde salió la tabla). */
  function loadPayload(p, extraNotes) {
    var rows = p.data || [];
    if (!rows.length) throw new Error('no hay filas de datos');
    var ops = [], parts = [], counts = {}, partsByOp = [], seenPart = [];
    rows.forEach(function (r) {
      var o = String(r.operator).trim(), t = String(r.part).trim();
      var oi = ops.indexOf(o);
      if (oi < 0) { oi = ops.length; ops.push(o); partsByOp.push([]); seenPart.push({}); }
      if (parts.indexOf(t) < 0) parts.push(t);
      if (!seenPart[oi][t]) { seenPart[oi][t] = true; partsByOp[oi].push(t); }
      var key = o + '\u0000' + t;
      // Con columna réplica el número de réplicas lo fija el mayor índice, no
      // el conteo de filas: así un archivo con huecos no encoge el estudio.
      counts[key] = Math.max(counts[key] || 0, r.replicate > 0 ? r.replicate : (counts[key] || 0) + 1);
    });
    var maxRep = Math.max.apply(null, Object.keys(counts).map(function (k) { return counts[k]; }));

    /* A que método va este archivo. La decisión entera vive en design.js, sin
       DOM, y aquí solo se aplica: era estar pegada al DOM lo que hacia que la
       única manera de ver F-02 fuera abrir el navegador e importar.

       Lo que cambio con F-02: el método que el archivo DECLARA (campo
       `method`, o su `format`) manda sobre lo que sugieran los nombres de las
       piezas, y ningún cambio de método se deduce ya en silencio de esos
       nombres. Lo que se deduce, se pregunta. */
    var categorical = looksCategorical(rows);
    /* Capacidad: un archivo que la declara, o uno de un solo "operador" que
       llega estando en capacidad, se queda en capacidad. Sin esto, la regla
       del anidado (ninguna pieza bajo dos operadores) preguntaria si cambiar. */
    var declared = MSADesign.methodOfPayload(p);
    /* Lo mismo para identificacion de distribucion: una columna, un proceso. */
    var colTarget = declared === 'capacidad' || declared === 'distribucion' ? declared
                  : (!declared && colStudy() && ops.length === 1 ? state.method : null);
    var stayCapability = !!colTarget;
    var routed = stayCapability ? { notes: [], changed: colTarget !== state.method,
                                    method: colTarget, question: null }
                                : MSADesign.route({
      activeMethod: state.method,
      explicitMethod: MSADesign.methodOfPayload(p),
      observed: MSADesign.observe(partsByOp),
      categorical: categorical,
      /* F-06: números con dos o tres niveles enteros tienen la forma de un
         pasa / no pasa codificado. No decide nada: hace que se pregunte. */
      coded: categorical ? null : MSADesign.looksCoded(rows),
      isAvailable: function (id) { return methodById(id).available; }
    });
    var notes = (extraNotes || []).concat(routed.notes);
    if (routed.changed) applyMethod(routed.method, false);
    if (routed.question && confirm(routed.question)) {
      applyMethod(routed.proposal, false);
      notes.push('Método cambiado a ' + routed.proposal + ' al importar, con tu confirmación; ' +
                 'el archivo no declaraba método.');
    } else if (routed.question) {
      /* Cancelar es una respuesta, no un silencio: queda constancia de la
         decisión. Y si la pregunta era la de F-06, la respuesta se recuerda:
         "son mediciones reales" no hay que contestarlo dos veces. */
      if (routed.codedNote) {
        state.codedOk = MSADesign.codedSignature(routed.coded);
        notes.push(routed.codedNote);
      } else {
        notes.push('Se conservó el método ' + state.method + ': el archivo no declara método y los ' +
                   'nombres de las piezas no bastan para deducirlo.');
      }
    }

    /* Las categorías y el estándar salen del propio archivo. El estándar es
       una propiedad de la pieza, así que basta la primera fila que lo traiga. */
    if (isAttribute()) {
      var cats = [], std = {};
      rows.forEach(function (r) {
        var v = String(r.value || '').trim();
        if (v && cats.indexOf(v) < 0) cats.push(v);
        var t = String(r.part).trim(), sv = String(r.standard || '').trim();
        if (sv) {
          if (cats.indexOf(sv) < 0) cats.push(sv);
          if (std[t] === undefined) std[t] = sv;
        }
      });
      if (cats.length) $('categories').value = cats.join(', ');
      state.standard = std;
      renderRejectOptions();

      /* --- La categoría de rechazo que el archivo DECLARA -----------------
       *
       * F-04 prohibe DEDUCIR cual categoría es la no conforme: tomarla del
       * orden de aparición intercambiaba la fuga con la falsa alarma, que
       * tienen umbrales y consecuencias opuestas. Un campo `rejectCategory`
       * en la configuración del archivo NO es una deducción: es una elección
       * declarada por quien escribió el archivo, igual que `categories`, que
       * ya se respeta. Ignorarla obligaba a re-elegir a mano algo que el
       * archivo decía, y dejaba el estudio de ejemplo del repositorio sin sus
       * tres cifras de decisión al importarlo.
       *
       * Lo que F-04 protege se conserva entero: la elección queda VISIBLE en
       * el desplegable -no se calcula con un valor que el usuario no ve- y se
       * dice de donde salió, para que un archivo con el lado equivocado se
       * pueda cazar. Y se valida contra las categorías que traen los datos:
       * una que no aparece no se aplica, y se avisa en vez de callar.
       * ------------------------------------------------------------------ */
      var declarada = p.config && typeof p.config.rejectCategory === 'string'
        ? p.config.rejectCategory.trim() : '';
      if (declarada) {
        var sel = $('rejectCategory');
        if (cats.indexOf(declarada) >= 0) sel.value = declarada;
        if (sel.value === declarada) {
          notes.push('Categoría de rechazo tomada del archivo: "' + declarada + '". De ella dependen la ' +
            'efectividad, el error de fuga y la falsa alarma.');
        } else {
          notes.push('El archivo declara "' + declarada + '" como categoría de rechazo, pero esa ' +
            'categoría no aparece en los datos' +
            (cats.length ? ', que traen "' + cats.join('" y "') + '"' : '') +
            '. No se aplicó; la categoría de rechazo queda sin elegir.');
        }
      }

      /* Las categorías del archivo salen en orden de aparición, que no dice
         nada de cual es el no conforme. Antes se preseleccionaba la segunda y
         se calculaba con ella; ahora se pide, porque de esa elección depende
         cual error es la fuga y cual la falsa alarma. */
      if (cats.length === 2 && Object.keys(std).length && !$('rejectCategory').value) {
        notes.push('El archivo trae estándar y dos categorías ("' + cats.join('" y "') + '"). ' +
          'Falta elegir la categoría de rechazo (pieza no conforme); de ella dependen la efectividad, ' +
          'el error de fuga y la falsa alarma.');
      }
    }

    var perOp = partsByOp.map(function (g) { return g.length; });
    if (isNested() && Math.min.apply(null, perOp) !== Math.max.apply(null, perOp)) {
      notes.push('Los operadores no traen el mismo número de lotes (entre ' +
        Math.min.apply(null, perOp) + ' y ' + Math.max.apply(null, perOp) +
        '): la tabla se arma con ' + perOp[0] + ' y las celdas que sobren quedan vacías.');
    }

    if (p.config) {
      if (p.config.studyName !== undefined) { $('studyName').value = p.config.studyName; renderStudyName(); }
      if (p.config.lsl !== undefined) $('lsl').value = p.config.lsl;
      if (p.config.usl !== undefined) $('usl').value = p.config.usl;
      if (p.config.tolerance !== undefined) $('tolerance').value = p.config.tolerance;
      if (p.config.processMean !== undefined) $('processMean').value = p.config.processMean;
      if (p.config.historicalSigma !== undefined) $('historicalSigma').value = p.config.historicalSigma;
      if (p.config.alpha !== undefined) $('alpha').value = String(p.config.alpha);
      if (p.config.interaction) $('interactionMode').value = p.config.interaction;
      if (p.config.studyVarMultiplier) $('svMultiplier').value = String(p.config.studyVarMultiplier);
      if (p.config.fDenominator) $('fDenominator').value = p.config.fDenominator;
      if (p.config.target !== undefined) $('target').value = p.config.target;
    }

    state.operators = colStudy() ? ['Proceso'] : ops;
    if (colStudy()) rows.forEach(function (r) { r.operator = 'Proceso'; });
    /* Cada método se queda con la estructura que le toca, y no se pisa la del
       otro: en el cruzado la lista de piezas es una sola y compartida; en el
       anidado cada operador trae la suya, y ahí los nombres si pueden
       coincidir entre operadores porque la identidad es el par. */
    if (isNested()) state.partsByOperator = partsByOp.map(function (g) { return g.slice(); });
    else state.parts = parts;
    $('numOperators').value = colStudy() ? 1 : ops.length;
    $('numParts').value = isNested() ? perOp[0] : parts.length;
    $('numReplicates').value = maxRep;
    if (colStudy()) {
      $('numMeasurements').value = parts.length * maxRep;
      setSubgroupSize(isDist() ? 1 : maxRep);
      capDerive(false);
    }
    renderNameInputs();
    if (!buildDataTable(false)) return;

    var seen = {};
    rows.forEach(function (r) {
      var o = String(r.operator).trim(), t = String(r.part).trim();
      var key = o + '\u0000' + t;
      var rep = r.replicate > 0 ? r.replicate - 1 : (seen[key] === undefined ? 0 : seen[key]);
      seen[key] = rep + 1;
      /* En atributos la celda es un <select>, no un <input>: el selector va
         por los atributos de datos y no por el nombre de la etiqueta. */
      var inp = $('dataTable').querySelector(
        '[data-op="' + cssEsc(o) + '"][data-part="' + cssEsc(t) + '"][data-rep="' + rep + '"]');
      if (inp) inp.value = String(r.value).trim();
    });
    validateLive();
    if (notes.length) showMessages($('configMsg'), [], notes);
    $('captureSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function cssEsc(s) { return String(s).replace(/["\\]/g, '\\$&'); }

  /* Después de cargar el ejemplo, el siguiente paso es Calcular: se lleva la
     columna hasta el botón y se resalta un momento. Antes la carga dejaba la
     vista arriba de la tabla de captura y el botón quedaba fuera de pantalla,
     sin pista de que hacer. El resalte se quita solo, o al pulsar. */
  var attentionTimer = null;

  /* Avisa a la guia paso a paso (guide.js) de que algo cambio: método, tabla,
     captura, resultado, ejemplo. La guia lee el estado de la página; esto solo
     le dice cuando mirar. */
  function notifyState(reason) {
    document.dispatchEvent(new CustomEvent('msa:state', { detail: { reason: reason } }));
  }

  /* Cambiar de método empieza otro estudio: la vista vuelve al principio de
     la captura y de los resultados, no se queda a media tabla anterior. */
  function resetScroll() {
    clearTimeout(attentionTimer);
    var calc = $('calcBtn');
    if (calc) calc.classList.remove('attention');
    [].slice.call(document.querySelectorAll('.col-capture, .results-panel')).forEach(function (el) {
      el.scrollTop = 0;
    });
    window.scrollTo(0, 0);
  }

  function guideToCalculate() {
    var btn = $('calcBtn');
    if (!btn || btn.disabled) return;
    notifyState('demo');
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    btn.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    btn.classList.remove('attention');
    clearTimeout(attentionTimer);
    // Se espera a que termine el desplazamiento: un pulso que ocurre mientras
    // la columna todavia se mueve no se alcanza a ver.
    attentionTimer = setTimeout(function () {
      btn.classList.add('attention');
      attentionTimer = setTimeout(function () { btn.classList.remove('attention'); }, 2600);
    }, reduce ? 0 : 450);
  }

  /* Ejemplo del método de atributos. NO es un dataset publicado: es un caso
     construido a mano para que se vea el método funcionando, con 30 piezas,
     3 evaluadores y 3 réplicas. El estándar alterna buena/mala (15 y 15), que
     es la mezcla que pide AIAG, y los errores se concentran en seis piezas de
     la zona límite. Cada evaluador falla de una manera distinta a propósito:
     Ana rechaza de más una pieza buena, Beto deja pasar dos malas sin
     contradecirse nunca, y Cruz se contradice en tres. Así se ve que las
     cifras separan tres problemas que no se arreglan igual.
     P = Pasa, N = No pasa; cada evaluador trae 30 piezas x 3 réplicas. */
  var ATTR_DEMO = {
    standard: 'PNPNPNPNPNPNPNPNPNPNPNPNPNPNPN',
    ratings: {
      'Ana': 'PPPNNNPPPNNNPPPNNNNNNNPNPPPNNNPPPNNNPPPNNNPPP' +
              'NNNPPPNNNPPPNNNPPPNNNPPPNNNPPPNNNPPPNNNPPPNNN',
      'Beto': 'PPPNNNPPPNNNPPPNNNPPPNNNPPPNNNPPPNNNPPPNNNPPP' +
              'NNNPPPNNNPPPNNNPPPPPPPPPPPPPPPNNNPPPNNNPPPNNN',
      'Cruz': 'PPPNNNPPPNNNPPPNNNPPPPPPNPPNNNPPPNNNPPPNNNPPP' +
              'NNNPPPNNNPPPNNNPPPNPNPPNNNNPPPNNNPPPNNNPPPNNN'
    }
  };

  /* Dataset de demostracion: apéndice del manual AIAG MSA 4.ª ed. */
  var AIAG = [
    [0.29, 0.41, 0.64, 0.08, 0.25, 0.07, 0.04, -0.11, -0.15],
    [-0.56, -0.68, -0.58, -0.47, -1.22, -0.68, -1.38, -1.13, -0.96],
    [1.34, 1.17, 1.27, 1.19, 0.94, 1.34, 0.88, 1.09, 0.67],
    [0.47, 0.50, 0.64, 0.01, 1.03, 0.20, 0.14, 0.20, 0.11],
    [-0.80, -0.92, -0.84, -0.56, -1.20, -1.28, -1.46, -1.07, -1.45],
    [0.02, -0.11, -0.21, -0.20, 0.22, 0.06, -0.29, -0.67, -0.49],
    [0.59, 0.75, 0.66, 0.47, 0.55, 0.83, 0.02, 0.01, 0.21],
    [-0.31, -0.20, -0.17, -0.63, 0.08, -0.34, -0.46, -0.56, -0.49],
    [2.26, 1.99, 2.01, 1.80, 2.12, 2.19, 1.77, 1.45, 1.87],
    [-1.36, -1.25, -1.31, -1.68, -1.62, -1.50, -1.49, -1.77, -2.16]
  ];
  /* El botón de ejemplo carga el dataset que le toca al método activo.
     En el anidado son las MISMAS mediciones con las piezas renumeradas 1 a 30,
     para que ninguna la midan dos operadores: es el caso con el que se valida
     el motor anidado (ver tests/tests-nested.js). No es un estudio destructivo
     real, y por eso se dice en el aviso. */
  function loadDemo() {
    if (isAttribute()) return loadAttributeDemo();
    if (isCapability()) return loadCapabilityDemo();
    if (isDist()) return loadDistDemo();
    var rows = [], ops = ['Operador A', 'Operador B', 'Operador C'], nested = isNested();
    AIAG.forEach(function (vals, i) {
      ops.forEach(function (op, oi) {
        var part = nested ? ('Lote ' + (oi * 10 + i + 1)) : ('Pieza ' + (i + 1));
        for (var k = 0; k < 3; k++) rows.push({ operator: op, part: part, value: vals[oi * 3 + k] });
      });
    });
    $('lsl').value = '-5'; $('usl').value = '5';
    $('tolerance').value = ''; $('processMean').value = ''; $('historicalSigma').value = '';
    loadPayload({ data: rows });
    guideToCalculate();
  }

  /* Ejemplo de capacidad: 25 subgrupos de 5, generados con NumPy (semilla 2,
     normal con media 10.004 y sigma 0.012, redondeados a milesimas) y
     elegidos estables. Especificacion 10.00 ± 0.06. Es un caso construido
     para ver el metodo, no un dataset publicado, y se dice al cargarlo. */
  var CAP_DEMO = [[10.006, 9.998, 9.999, 9.975, 10.026], [10.018, 10.0, 10.013, 10.007, 9.997],
    [10.016, 10.0, 10.0, 9.994, 10.009], [10.003, 10.011, 9.997, 10.006, 9.993],
    [10.014, 10.006, 10.008, 10.009, 9.992], [10.013, 10.029, 9.984, 9.983, 9.986],
    [10.014, 10.006, 10.017, 10.013, 10.007], [10.007, 10.002, 10.014, 9.99, 9.999],
    [10.007, 10.026, 9.995, 9.991, 9.997], [10.016, 10.001, 10.02, 9.982, 10.018],
    [10.016, 9.987, 10.006, 10.019, 10.005], [10.016, 10.032, 10.007, 10.001, 9.995],
    [10.012, 10.002, 10.002, 10.003, 10.012], [9.991, 9.986, 9.975, 10.018, 10.005],
    [10.022, 10.004, 9.995, 10.01, 10.003], [9.989, 9.993, 10.025, 10.008, 10.009],
    [10.001, 9.996, 10.015, 10.003, 9.995], [10.002, 9.993, 10.006, 10.018, 9.994],
    [10.021, 9.996, 10.006, 9.994, 10.001], [10.005, 9.999, 9.996, 9.996, 9.994],
    [9.985, 10.001, 10.009, 10.015, 10.012], [10.033, 10.008, 9.999, 10.026, 9.991],
    [10.016, 9.993, 10.008, 9.98, 10.015], [10.002, 9.992, 10.024, 10.013, 10.005],
    [9.995, 10.003, 10.002, 10.013, 10.014]];

  function loadCapabilityDemo() {
    var rows = [];
    CAP_DEMO.forEach(function (g, i) {
      g.forEach(function (v, k) { rows.push({ operator: 'Proceso', part: 'Subgrupo ' + (i + 1), replicate: k + 1, value: v }); });
    });
    $('lsl').value = '9.94'; $('usl').value = '10.06';
    loadPayload({ method: 'capacidad', data: rows });
    showMessages($('configMsg'), [], ['Ejemplo cargado: 25 subgrupos de 5 mediciones generados para mostrar ' +
      'el método, con especificación 10.00 ± 0.06. No es un conjunto de datos publicado.']);
    guideToCalculate();
  }

  /* Ejemplo de identificacion de distribucion: 80 mediciones de planicidad
     (mm) generadas con NumPy (semilla 2026) de una Weibull desplazada,
     redondeadas a 3 decimales. Sesgadas a la derecha a proposito: la normal
     no se ajusta y otras candidatas si. */
  var DIST_DEMO = [0.026, 0.064, 0.039, 0.048, 0.056, 0.059, 0.065, 0.016, 0.054, 0.046, 0.074, 0.097, 0.067, 0.039,
    0.027, 0.043, 0.032, 0.055, 0.036, 0.058, 0.103, 0.04, 0.054, 0.019, 0.065, 0.062, 0.051, 0.079, 0.037, 0.094,
    0.057, 0.055, 0.044, 0.061, 0.036, 0.079, 0.095, 0.026, 0.089, 0.029, 0.024, 0.025, 0.034, 0.097, 0.054, 0.07,
    0.073, 0.044, 0.038, 0.067, 0.051, 0.066, 0.088, 0.071, 0.041, 0.103, 0.03, 0.033, 0.013, 0.101, 0.045, 0.037,
    0.044, 0.034, 0.089, 0.117, 0.041, 0.11, 0.07, 0.048, 0.082, 0.052, 0.051, 0.096, 0.07, 0.025, 0.054, 0.028,
    0.058, 0.043];
  function loadDistDemo() {
    var rows = DIST_DEMO.map(function (v, i) {
      return { operator: 'Proceso', part: 'Subgrupo ' + (i + 1), replicate: 1, value: v };
    });
    loadPayload({ method: 'distribucion', data: rows });
    showMessages($('configMsg'), [], ['Ejemplo cargado: 80 mediciones de planicidad (mm) generadas para mostrar ' +
      'el método. No es un conjunto de datos publicado.']);
    guideToCalculate();
  }

  function loadAttributeDemo() {
    var CAT = { P: 'Pasa', N: 'No pasa' }, rows = [];
    $('categories').value = 'Pasa, No pasa';
    renderRejectOptions();
    $('rejectCategory').value = 'No pasa';

    state.standard = {};
    for (var i = 0; i < ATTR_DEMO.standard.length; i++) {
      state.standard['Pieza ' + (i + 1)] = CAT[ATTR_DEMO.standard.charAt(i)];
    }
    Object.keys(ATTR_DEMO.ratings).forEach(function (op) {
      var sig = ATTR_DEMO.ratings[op];
      for (var k = 0; k < sig.length; k++) {
        var part = 'Pieza ' + (Math.floor(k / 3) + 1);
        rows.push({ operator: op, part: part, replicate: (k % 3) + 1,
                    value: CAT[sig.charAt(k)], standard: state.standard[part] });
      }
    });
    loadPayload({ data: rows });
    showMessages($('configMsg'), [], ['Ejemplo cargado: caso construido a mano (30 piezas, 3 evaluadores, ' +
      '3 réplicas) para mostrar el método. No es un conjunto de datos publicado. Cada evaluador ' +
      'falla de un modo distinto: Ana rechaza una pieza buena, Beto deja pasar dos malas sin ' +
      'contradecirse y Cruz se contradice en tres.']);
    guideToCalculate();
  }

  function clearData() {
    if (!confirm('Se borrarán todas las mediciones capturadas. ¿Limpiar las mediciones?')) return;
    inputs().forEach(function (i) { i.value = ''; });
    validateLive();
    $('resultsSection').hidden = true;
    resetResultViz();
    state.result = null; state.stamp = null;
    refreshStale();
  }

  function resetAll() {
    if (!confirm('Se borrarán la configuración y los datos del estudio. ¿Reiniciar el estudio?')) return;
    state = { method: state.method, operators: [], parts: [], partsByOperator: [],
              replicates: 2, result: null, stamp: null, standard: {}, codedOk: '' };
    $('numOperators').value = 3; $('numParts').value = 10; $('numReplicates').value = 3;
    $('studyName').value = ''; renderStudyName();
    $('lsl').value = ''; $('usl').value = '';
    $('tolerance').value = ''; $('processMean').value = ''; $('historicalSigma').value = '';
    $('alpha').value = '0.25'; $('interactionMode').value = 'auto';
    $('svMultiplier').value = '6'; $('fDenominator').value = 'interaction';
    $('categories').value = 'Pasa, No pasa'; renderRejectOptions();
    renderNameInputs();
    validateConfig();
    $('captureSection').hidden = true;
    syncGenerateLabel();
    $('resultsSection').hidden = true;
    resetResultViz();
    clearMessages($('configMsg'));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ------------------------------------------------------------------ *
   * Reporte impreso
   * Imprimir la página tal cual sacaba solo la pestana abierta (cero
   * gráficas), la tabla de captura con sus recuadros vacios y la barra de
   * herramientas. Aquí se arma el reporte: encabezado con el nombre del
   * estudio y sus parámetros, y anexo con las mediciones como texto. El resto
   * (veredictos, tablas, gráficas) es el mismo DOM de pantalla, repaginado por
   * la hoja de estilos de impresión.
   * ------------------------------------------------------------------ */
  var printRestore = null;

  function preparePrint() {
    if (printRestore) return;                       // ya preparado (Ctrl+P sobre el botón)
    var theme = currentTheme();
    var revealed = [], unfolded = [], msgMark = null;

    /* EL RESTAURADOR SE REGISTRA ANTES DE TOCAR LA PANTALLA.
       Antes se armaba al final, así que si la preparacion fallaba a mitad --
       y F-03 era exactamente eso: el encabezado lanzaba TypeError en
       atributos -- la pantalla se quedaba rota y sin manera de volver:
       paneles del otro método revelados, tema claro forzado sobre un usuario
       que tenia el oscuro, y ningún printRestore que el evento afterprint
       pudiera llamar. Registrar primero cuesta nada y quita ese modo de fallo
       entero: pase lo que pase después, la pantalla vuelve a su sitio. */
    printRestore = function () {
      revealed.forEach(function (el) { el.hidden = true; });
      unfolded.forEach(function (el) { el.open = false; });
      if (theme === 'dark') applyTheme('dark', false);
      document.documentElement.classList.remove('printing');
      document.documentElement.classList.remove('rr-print');
      $('rrReport').innerHTML = '';
      if (msgMark) { msgMark.parentNode.insertBefore($('resultMsg'), msgMark); msgMark.parentNode.removeChild(msgMark); }
      MSACharts.resizeAll();
      printRestore = null;
    };

    try {
      /* Los paneles ocultos hay que revelarlos ANTES de imprimir: un lienzo
         que nunca estuvo visible se dibujo en 0x0 y saldría en blanco. Solo
         los del método ACTIVO: los del otro existen en el mismo HTML y
         saldrían impresos con sus tablas vacías. */
      var method = state.method;
      [].slice.call(document.querySelectorAll('.tab-panel[hidden]'))
        .filter(function (el) { return appliesToMethod(el, method); })
        .forEach(function (el) { el.hidden = false; revealed.push(el); });
      /* Los supuestos del método van plegados en pantalla, pero el papel no
         se puede desplegar: se imprimen abiertos y se vuelven a plegar. */
      [].slice.call(document.querySelectorAll('#resultMsg details.assumptions:not([open])'))
        .forEach(function (el) { el.open = true; unfolded.push(el); });
      // El tema oscuro se imprimiria con fondos negros; los lienzos son mapas
      // de bits, así que no basta con CSS: hay que redibujar en claro.
      if (theme === 'dark') applyTheme('light', false);
      document.documentElement.classList.add('printing');
      buildPrintHeader();
      buildPrintAnnex();
      /* En el papel los avisos van al final del reporte, antes del anexo de
         datos. Se mueve el nodo y se devuelve a su lugar al terminar. */
      var msgBox = $('resultMsg');
      if (msgBox && msgBox.textContent.trim()) {
        msgMark = document.createComment('resultMsg');
        msgBox.parentNode.insertBefore(msgMark, msgBox);
        $('printAnnex').parentNode.insertBefore(msgBox, $('printAnnex'));
      }
      /* R&R: el reporte es un documento propio (rediseño aprobado). */
      if ((state.method === 'cruzado' || state.method === 'anidado') && buildRrReport()) {
        document.documentElement.classList.add('rr-print');
      }
      void document.body.offsetHeight;              // fuerza el reflujo antes de medir
      MSACharts.resizeAll();
    } catch (e) {
      /* Que el reporte salga incompleto es malo; que la aplicación se quede
         rota después de imprimir es peor. Se deja constancia visible en el
         propio encabezado -- para que nadie firme un reporte creyendo que
         esta completo -- y se sigue: el restaurador ya esta puesto. */
      try {
        $('printHeader').innerHTML =
          '<h1 class="rep-title">' + esc(studyName() || 'Estudio') + '</h1>' +
          '<p class="rep-sub">No se pudo armar el encabezado de este reporte: ' +
          esc(e.message) + '.</p>';
      } catch (e2) { /* ni eso: mejor un reporte sin encabezado que una app rota */ }
    }
  }

  function restoreAfterPrint() { if (printRestore) printRestore(); }

  /* Capa fina sobre MSAReport.headerRows: aquí solo se lee la pantalla y se
     pinta. Que filas van en cada método lo decide el modelo puro, que se
     prueba en Node contra los tres resultados reales (tests/tests-report.js).
     Mientras esa decisión vivio aquí dentro, la única manera de descubrir que
     estaba rota era abrir el navegador e imprimir. */
  function buildPrintHeader() {
    var m = activeMethod();
    var rows = MSAReport.printRows(state.result, {
      date: new Date().toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric' }),
      method: state.method,
      operators: state.operators.length,
      parts: partsPerOperator(),
      replicates: state.replicates,
      countLabel: m.countLabel,
      repCountLabel: m.repCountLabel,
      spec: specLabel(),
      target: isCapability() ? $('target').value.trim() : '',
      multiplier: $('svMultiplier').value,
      alpha: $('alpha').value,
      /* F-05. El botón queda deshabilitado cuando el resultado caduco, pero
         Ctrl+P dispara beforeprint igual, así que la regla vive también aquí:
         un resultado que ya no es de estos datos no se imprime como si lo
         fuera. El modelo lo trata como "sin calcular" y lo dice. */
      stale: resultIsStale(),
      /* F-03.1: antes de calcular no hay resultado del que sacar la categoría
         de rechazo, y el encabezado de un estudio de atributos sin calcular la
         necesita. Se lee de la pantalla, como el resto de este contexto. */
      rejectCategory: $('rejectCategory') ? $('rejectCategory').value : ''
    });
    /* El subtitulo sale del método activo, no del atributo data-method del
       documento: si ese atributo faltara, methodById cae al primer método y el
       reporte de un estudio de atributos se encabezaria "Crossed ANOVA". */
    /* Como el rediseño aprobado: rótulo y título a la izquierda, fecha a la
       derecha, y las condiciones del estudio en una franja de celdas. */
    var date = rows.length && rows[0][0] === 'Fecha' ? rows.shift()[1] : '';
    $('printHeader').innerHTML =
      '<div class="rep-top"><div><p class="rep-kicker">' + esc(m.badge) + ' &middot; MSA Toolkit</p>' +
      '<h1 class="rep-title">' + esc(studyName() || (isCapability() ? 'Estudio de capacidad del proceso' : isDist() ? 'Identificación de distribución' : 'Estudio MSA')) + '</h1></div>' +
      '<p class="rep-date">' + esc(date) + '</p></div>' +
      '<div class="rep-meta">' + rows.map(function (row) {
        return '<div><span>' + esc(row[0]) + '</span><strong>' + esc(row[1]) + '</strong></div>';
      }).join('') + '</div>';
  }

  function specLabel() {
    var tol = $('tolerance').value.trim();
    if (tol) return 'Tolerancia directa = ' + tol;
    var lsl = $('lsl').value.trim(), usl = $('usl').value.trim();
    if (lsl && usl) return 'LSL = ' + lsl + ' , USL = ' + usl;
    if (lsl) return 'LSL = ' + lsl + ' (unilateral)';
    if (usl) return 'USL = ' + usl + ' (unilateral)';
    return 'Sin especificación';
  }

  /* ------------------------------------------------------------------ *
   * Reporte impreso de R&R (cruzado y anidado), rediseño aprobado el
   * 6-dic-2026. Es un documento propio, no la pantalla impresa: tres hojas
   * con tarjetas, la tabla de evaluación, componentes a lo ancho, seis
   * gráficas, ANOVA, método y anexo. Las gráficas son las de Chart.js,
   * tomadas como imagen al tamaño del papel (MSACharts.snapshot).
   * ------------------------------------------------------------------ */
  function rrLevelTag(t, fallback) {
    if (!t) return '';
    var lvl = t.level, txt = fallback || BAND_SHORT[lvl] || String(t.label).split('(')[0].trim();
    return '<span class="rr-b ' + lvl + '">' + esc(txt) + '</span>';
  }
  function rrScale(value, ci) {
    var pc = function (v) { return Math.max(0, Math.min(100, v)).toFixed(2) + '%'; };
    var h = '<div class="rr-scale"><div class="rr-fill" style="width:' + pc(value) + '"></div>' +
      [10, 30].map(function (c) {
        return '<div class="rr-cut" style="left:' + c + '%"></div><div class="rr-cutl" style="left:' + c + '%">' + c + ' %</div>';
      }).join('') + '</div><div class="rr-ends"><span>0 %</span><span>100 %</span></div>';
    if (ci) {
      h += '<div class="rr-ci"><div class="rr-ci-line" style="left:' + pc(ci.lo) + ';width:calc(' + pc(ci.hi) + ' - ' + pc(ci.lo) + ')"></div>' +
        '<div class="rr-ci-cap" style="left:' + pc(ci.lo) + '"></div><div class="rr-ci-cap" style="left:' + pc(ci.hi) + '"></div>' +
        '<div class="rr-ci-dot" style="left:' + pc(value) + '"></div></div>';
    }
    return h;
  }
  function rrCard(label, value, tag, body, foot) {
    return '<div class="rr-card"><div class="rr-card-h"><span class="rr-k">' + label + '</span>' + tag + '</div>' +
      '<div class="rr-v">' + value + '</div>' + body + '<p class="rr-foot">' + foot + '</p></div>';
  }
  function rrSmall(label, value, tag, foot) {
    return '<div class="rr-small"><div><span class="rr-k">' + label + '</span><p class="rr-foot">' + foot + '</p></div>' +
      '<div class="rr-small-v"><span>' + value + '</span>' + tag + '</div></div>';
  }
  function rrHead(title, sub, sheet, total, date) {
    return '<header class="rr-head"><div class="rr-head-top"><span>MSA Toolkit / ' + esc(activeMethod().badge) + '</span>' +
      '<span>' + esc(date) + ' · Hoja ' + sheet + ' de ' + total + '</span></div>' +
      '<h1>' + esc(title) + '</h1>' + (sub ? '<p class="rr-sub">' + esc(sub) + '</p>' : '') + '</header>';
  }
  var rrSnaps = [];
  function rrFig(title, id, cap, w, h) {
    var cv = MSACharts.snapshot(id, w, h);
    if (!cv) return '';
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', title);
    rrSnaps.push(cv);
    // Lugar marcado; el canvas se inserta despues de armar el HTML.
    return '<figure class="rr-fig"><figcaption>' + esc(title) + '</figcaption><div class="rr-snap" data-snap="' + (rrSnaps.length - 1) + '"></div>' +
      (cap ? '<p>' + esc(cap) + '</p>' : '') + '</figure>';
  }

  function buildRrReport() {
    var box = $('rrReport');
    box.innerHTML = '';
    rrSnaps = [];
    var r = state.result;
    if (!r || !r.metrics || r.model === 'attribute' || r.model === 'capability' || resultIsStale()) return false;
    var nested = r.model === 'nested', m = r.metrics, a = r.assessment || {};
    var date = new Date().toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric' });
    var rows = MSAReport.printRows(r, { method: state.method, operators: state.operators.length, parts: partsPerOperator(),
      replicates: state.replicates, countLabel: activeMethod().countLabel, repCountLabel: activeMethod().repCountLabel,
      spec: specLabel(), multiplier: $('svMultiplier').value, alpha: $('alpha').value, date: date });
    var meta = {};
    rows.forEach(function (row) { meta[row[0]] = row[1]; });
    var spec = String(meta['Especificación'] || '').replace(/ ,/g, ',').replace(/ = /g, ' ').replace(/-/g, '−');
    var sub = [nested ? 'ANOVA anidado' : 'ANOVA', meta['Estudio'], spec,
               meta['Multiplicador'] ? 'Multiplicador ' + meta['Multiplicador'] : '',
               meta['Alfa'] ? 'Alfa ' + meta['Alfa'] : ''].filter(Boolean).join(' · ');
    var title = studyName() || (nested ? 'Estudio Gage R&R anidado' : 'Estudio Gage R&R cruzado');
    var h = '<section class="rr-sheet">' + rrHead(title, sub, 1, 3, date);

    if (r.inconclusive) {
      h += '<p class="rr-note">Estudio no concluyente: las mediciones no tienen variación con la cual estimar la ' +
        'repetibilidad, así que no se clasifica.</p></section>';
      box.innerHTML = h;
      return true;
    }

    /* --- Tarjetas */
    var iv = r.interval && r.interval.studyVar && r.interval.studyVar.lo !== null ? r.interval.studyVar : null;
    var conf = r.interval ? Math.round(100 * r.interval.conf) : 95;
    var fmtP = function (v) { return v === null || v === undefined ? '-' : v.toFixed(2) + ' %'; };
    h += '<div class="rr-cards">' +
      rrCard('% Study Variation', fmtP(m.pctStudyVar), rrLevelTag(a.studyVar),
        rrScale(m.pctStudyVar, iv ? { lo: iv.lo, hi: iv.hi } : null),
        iv ? 'Intervalo al ' + conf + ' % (' + esc(r.interval.method || '') + '): ' + iv.lo.toFixed(2) + ' a ' + iv.hi.toFixed(2) + ' %' : 'Sin intervalo.') +
      (m.pctTolerance !== null
        ? rrCard('% Tolerance (P/T)', fmtP(m.pctTolerance), rrLevelTag(a.tolerance), rrScale(m.pctTolerance, null),
            'Sin intervalo: el de % Study Variation no aplica aquí.')
        : rrCard('% Tolerance (P/T)', '-', '', '<p class="rr-body">Sin LSL y USL ni tolerancia directa.</p>', 'No se calcula.')) +
      rrCard('Categorías distintas (NDC)', r.ndc === null ? '-' : String(r.ndc), rrLevelTag(a.ndc, a.ndc && a.ndc.level === 'ok' ? 'Suficiente' : 'Insuficiente'),
        r.ndcRaw !== null && isFinite(r.ndcRaw)
          ? '<p class="rr-body">1.41 × σ piezas / σ Gage R&amp;R = ' + r.ndcRaw.toFixed(2) + ', parte entera ' + r.ndc + '.</p>' : '',
        'Criterio AIAG: 5 o más.') +
      '</div><div class="rr-smalls">' +
      rrSmall('% Contribución, Gage R&amp;R', fmtP(m.pctContribution), rrLevelTag(a.contribution), 'Referencia Minitab: 1 a 9 %') +
      rrSmall('ICC (Wheeler)', r.icc === null || r.icc === undefined ? '-' : r.icc.toFixed(3),
        a.emp ? '<span class="rr-b ' + a.emp.level + '">' + esc(String(a.emp.label).replace(/^Monitor de /, '').split(' (')[0].replace(/^./, function (c) { return c.toUpperCase(); })) + '</span>' : '',
        'Complementario al criterio AIAG') +
      '</div>';
    h += '<p class="rr-crit"><strong>Criterio de referencia AIAG:</strong> menos de 10 %, Aceptable · 10 a 30 %, Condicional · ' +
      'más de 30 %, No aceptable.</p>';

    /* --- Tabla 1: evaluación (las tres bases en una tabla) */
    var showTol = r.tolerance !== null;
    var t = '<table class="rr-t"><caption>Tabla 1. Evaluación del sistema de medición</caption><thead><tr><th>Fuente</th>' +
      '<th>Desv. estándar</th><th>Variación (' + r.studyVarMultiplier + ' s)</th><th>% Study Var.</th>' +
      (showTol ? '<th>% Tolerance</th>' : '') + '<th>% Contribución</th></tr></thead><tbody>';
    r.components.forEach(function (c) {
      var strong = c.key === 'grr' || c.key === 'total';
      var cell = function (v) { return strong && c.key === 'grr' ? '<strong>' + v + '</strong>' : v; };
      t += '<tr class="ind-' + c.indent + '"><td>' + (strong ? '<strong>' + esc(c.source) + '</strong>' : esc(c.source)) + '</td>' +
        '<td>' + num(c.stdDev, 4) + '</td><td>' + num(c.studyVar, 4) + '</td><td>' + cell(pct(c.pctStudyVar)) + '</td>' +
        (showTol ? '<td>' + cell(pct(c.pctTolerance)) + '</td>' : '') + '<td>' + pct(c.pctContribution) + '</td></tr>';
    });
    t += '</tbody></table>';
    if (!nested && r.model !== 'with-interaction') t += '<p class="rr-tn">Modelo sin interacción: la reproducibilidad es el componente Operador.</p>';
    h += t;
    h += rrFig('Componentes de variación · porcentaje de cada fuente en las tres bases', 'chartComponents', '', 980, 270);
    h += '</section>';

    /* --- Hoja 2: seis gráficas */
    var it = r.interactionTest;
    var figs = [
      ['Carta X-barra por operador', 'chartXbar', 'Promedio de las réplicas de cada pieza. Líneas: promedio general y límites de control.'],
      ['Carta R por operador', 'chartR', 'Rango de las réplicas de cada pieza; en rojo, los rangos sobre el límite superior.'],
      nested ? ['Mediciones por operador', 'chartByOperator', 'Caja del primer al tercer cuartil y mediana.']
             : ['Mediciones por pieza', 'chartByPart', 'Mediciones de cada pieza, un color por operador. Línea: promedio de la pieza.'],
      nested ? ['Rangos por operador', 'chartRangesByOperator', 'Rango de las réplicas de cada lote, por operador.']
             : ['Interacción operador × pieza', 'chartInteraction', it ? 'F = ' + it.f.toFixed(3) + ', p = ' + (it.p < 0.001 ? '< 0.001' : it.p.toFixed(3)) +
                 (it.p > it.alpha ? ', mayor que alfa = ' + it.alpha + ': la interacción se agrupa con la repetibilidad.'
                                  : ', no mayor que alfa = ' + it.alpha + ': la interacción se conserva en el modelo.') : ''],
      ['Residuos: gráfica normal', 'chartResidualQQ', 'Residuos ordenados contra el cuantil normal.'],
      ['Residuos contra ajustados', 'chartResidualFit', 'Residuo de cada medición contra su valor ajustado. Línea: cero.']
    ];
    h += '<section class="rr-sheet rr-break">' + rrHead('Gráficas del estudio', nested
        ? 'Cartas por operador, distribución, rangos y residuos' : 'Cartas por operador, mediciones por pieza, interacción y residuos', 2, 3, date) +
      '<div class="rr-figs">' + figs.map(function (f) { return rrFig(f[0], f[1], f[2], 640, 330); }).join('') + '</div></section>';

    /* --- Hoja 3: ANOVA, método y anexo */
    h += '<section class="rr-sheet rr-break">' + rrHead('ANOVA, método y datos', 'Análisis de varianza, definiciones y mediciones capturadas', 3, 3, date);
    var an = '<table class="rr-t"><caption>Tabla 2. ' + (nested ? 'ANOVA anidado' : 'Análisis de varianza (' +
      (r.model === 'with-interaction' ? 'con interacción' : 'sin interacción') + ')') + '</caption>' +
      '<thead><tr><th>Fuente</th><th>GL</th><th>SC</th><th>CM</th><th>F</th><th>p</th></tr></thead><tbody>';
    r.anova.forEach(function (row) {
      an += '<tr><td>' + (row.source === 'Total' ? '<strong>Total</strong>' : esc(row.source)) + '</td><td>' + row.df + '</td><td>' + num(row.ss, 4) +
        '</td><td>' + (row.ms === null ? '' : num(row.ms, 4)) + '</td><td>' + (row.f === null ? '' : row.f.toFixed(3)) + '</td><td>' + pval(row.p) + '</td></tr>';
    });
    an += '</tbody></table>';
    if (!nested && r.model !== 'with-interaction' && r.anovaFull && it) {
      var ix = r.anovaFull.rows.filter(function (x) { return x.source === 'Operador * Parte'; })[0];
      if (ix) an += '<p class="rr-tn">Con interacción: Operador × Pieza, GL ' + ix.df + ', SC ' + num(ix.ss, 4) + ', CM ' + num(ix.ms, 4) +
        ', F ' + it.f.toFixed(3) + ', p = ' + (it.p < 0.001 ? '< 0.001' : it.p.toFixed(3)) + '.</p>';
    }
    h += an;
    var k = r.studyVarMultiplier;
    var mn = [
      ['% Study Variation', 'sigma de cada fuente entre sigma total; no suma 100 %.'],
      ['% Contribución', 'varianza de cada fuente entre varianza total; suma 100 %.'],
      ['% Tolerance', '(' + k + ' × sigma del Gage R&amp;R) / (USL − LSL).'],
      ['NDC', 'parte entera de 1.41 × sigma de piezas / sigma del Gage R&amp;R.'],
      ['ICC (Wheeler)', 'varianza de piezas entre varianza total. 0.80 o más, primera clase.'],
      ['Intervalo', r.interval && r.interval.method ? esc(r.interval.method) + ' al ' + conf + ' % sobre % Study Variation.' : 'no disponible para este estudio.'],
      ['Piezas', '% Study Variation depende de que las piezas cubran el rango del proceso; los datos no permiten comprobarlo.'],
      ['Residuos', r.residuals && r.residuals.model === 'celda' ? 'ajustado = media de la celda operador-pieza.'
        : nested ? 'ajustado = media del lote.' : 'modelo aditivo: ajustado = media del operador + media de la pieza − media global.']
    ];
    if (nested) mn.push(['Modelo anidado', 'cada operador mide sus propios lotes; Pieza (Operador) es la variación entre lotes y la ' +
      'repetibilidad incluye cualquier diferencia real entre muestras de un mismo lote.']);
    h += '<div class="rr-method"><p class="rr-mh">Método</p><div class="rr-cols">' +
      mn.map(function (x) { return '<p><strong>' + x[0] + ':</strong> ' + x[1] + '</p>'; }).join('') + '</div></div>';
    var avisos = (state.result.warnings || []);
    if (avisos.length) {
      h += '<div class="rr-avisos"><p class="rr-mh">Avisos</p><ul>' +
        avisos.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div>';
    }
    h += rrAnnex(nested);
    h += '</section>';
    box.innerHTML = h;
    [].slice.call(box.querySelectorAll('.rr-snap')).forEach(function (el) {
      el.parentNode.replaceChild(rrSnaps[+el.getAttribute('data-snap')], el);
    });
    rrSnaps = [];
    return true;
  }

  /* Anexo ancho: un renglón por pieza y las réplicas de cada operador en
     columnas (cruzado). En el anidado cada operador tiene sus lotes: un
     renglón por lote, con su operador. */
  function rrAnnex(nested) {
    var vals = readValues(), k = state.replicates, n = 0;
    var cell = function (op, pt, j) {
      var v = (vals[op + '\u0000' + pt + '\u0000' + j] || '').trim();
      if (v !== '') n++;
      return '<td>' + esc(v || '-') + '</td>';
    };
    var h = '<table class="rr-t rr-annex"><caption>Anexo. Mediciones capturadas</caption><thead>';
    if (!nested) {
      h += '<tr><th rowspan="2">' + esc(activeMethod().partWord) + '</th>' + state.operators.map(function (op) {
        return '<th colspan="' + k + '" class="c">' + esc(op) + '</th>'; }).join('') + '</tr><tr>' +
        state.operators.map(function () { var s = ''; for (var i = 1; i <= k; i++) s += '<th class="c">' + i + '</th>'; return s; }).join('') +
        '</tr></thead><tbody>';
      partsOfOperator(0).forEach(function (pt) {
        h += '<tr><td>' + esc(pt) + '</td>' + state.operators.map(function (op) {
          var s = ''; for (var j = 0; j < k; j++) s += cell(op, pt, j); return s; }).join('') + '</tr>';
      });
    } else {
      h += '<tr><th>Operador</th><th>' + esc(activeMethod().partWord) + '</th>';
      for (var i = 1; i <= k; i++) h += '<th class="c">' + i + '</th>';
      h += '</tr></thead><tbody>';
      state.operators.forEach(function (op, oi) {
        partsOfOperator(oi).forEach(function (pt) {
          h += '<tr><td>' + esc(op) + '</td><td>' + esc(pt) + '</td>';
          for (var j = 0; j < k; j++) h += cell(op, pt, j);
          h += '</tr>';
        });
      });
    }
    return h + '</tbody></table><p class="rr-tn">' + n + ' mediciones. Los cálculos del reporte salen de estos datos.</p>';
  }

  /* Capacidad: sin columna de operador (es uno solo y oculto). Individuales
     van en columnas de « # | Medición » para no gastar una hoja por cada
     30 renglones; subgrupos, un renglón por subgrupo. */
  function buildCapabilityAnnex() {
    var vals = readValues(), k = state.replicates, parts = partsOfOperator(0), n = 0, h;
    var stale = resultIsStale();
    if (k === 1) {
      var all = parts.map(function (pt) { return (vals['Proceso\u0000' + pt + '\u00000'] || '').trim(); });
      var per = Math.ceil(all.length / 4), cols = [];
      for (var c = 0; c < all.length; c += per) cols.push(all.slice(c, c + per).map(function (v, i) { return [c + i + 1, v]; }));
      h = '<div class="annex-cols">' + cols.map(function (col) {
        return '<table><thead><tr><th>#</th><th>Medición</th></tr></thead><tbody>' + col.map(function (p) {
          if (p[1] !== '') n++;
          return '<tr><td>' + p[0] + '</td><td>' + esc(p[1] || '-') + '</td></tr>';
        }).join('') + '</tbody></table>';
      }).join('') + '</div>';
    } else {
      h = '<table><thead><tr><th class="txt">Subgrupo</th>';
      for (var i = 1; i <= k; i++) h += '<th>' + i + '</th>';
      h += '</tr></thead><tbody>';
      parts.forEach(function (pt) {
        h += '<tr><td class="txt">' + esc(pt) + '</td>';
        for (var j = 0; j < k; j++) {
          var v = (vals['Proceso\u0000' + pt + '\u0000' + j] || '').trim();
          if (v !== '') n++;
          h += '<td>' + esc(v || '-') + '</td>';
        }
        h += '</tr>';
      });
      h += '</tbody></table>';
    }
    $('printAnnex').innerHTML = '<h2>Anexo. Mediciones capturadas</h2>' +
      '<p class="annex-note" style="margin:0 0 8px">' + n + (k === 1 ? ' mediciones individuales' :
        ' mediciones en ' + parts.length + ' subgrupos de ' + k) + ', en el orden de captura.</p>' + h +
      '<p class="annex-note">' + (stale
        ? 'ATENCIÓN: los datos cambiaron después del último cálculo, así que los resultados de ' +
          'este reporte NO salen de estas mediciones. Vuelve a calcular antes de usarlo.'
        : 'Los cálculos de este reporte salen exactamente de estos datos.') + '</p>';
  }

  function buildPrintAnnex() {
    if (colStudy()) { buildCapabilityAnnex(); return; }
    var vals = readValues(), k = state.replicates;
    var attr = isAttribute(), std = attr ? readStandard() : {};
    var withStd = Object.keys(std).length > 0;
    var title = '<h2>Anexo. ' + (attr ? 'Clasificaciones capturadas' : 'Mediciones capturadas') + '</h2>';
    var h = '<table><thead><tr>' +
      '<th class="txt">' + (attr ? 'Evaluador' : 'Operador') + '</th><th class="txt">' +
      activeMethod().partWord + '</th>' +
      (withStd ? '<th class="txt">Estándar</th>' : '');
    for (var i = 1; i <= k; i++) h += '<th>' + activeMethod().repWord + ' ' + i + '</th>';
    h += '</tr></thead><tbody>';
    var head = h, n = 0, trs = [];
    state.operators.forEach(function (op, oi) {
      partsOfOperator(oi).forEach(function (pt) {
        var tr = '<tr><td class="txt">' + esc(op) + '</td><td class="txt">' + esc(pt) + '</td>' +
             (withStd ? '<td class="txt">' + esc(std[pt] || '-') + '</td>' : '');
        for (var j = 0; j < k; j++) {
          var v = (vals[op + '\u0000' + pt + '\u0000' + j] || '').trim();
          if (v !== '') n++;
          tr += '<td>' + esc(v || '-') + '</td>';
        }
        trs.push(tr + '</tr>');
      });
    });
    /* Con muchos renglones y pocas columnas, la tabla va partida en dos
       mitades lado a lado: la mitad de hojas para los mismos datos. */
    var split = trs.length > 30 && k <= 4;
    var half = split ? Math.ceil(trs.length / 2) : trs.length;
    h = title + (split ? '<div class="annex-cols annex-cols-2">' : '') +
      head + trs.slice(0, half).join('') + '</tbody></table>' +
      (split ? head + trs.slice(half).join('') + '</tbody></table></div>' : '');
    h += '<p class="annex-note">' + n +
      (attr ? ' clasificaciones capturadas. ' : ' mediciones capturadas. ') +
      (resultIsStale()
        /* F-05: la frase de siempre seria falsa aquí. Se dice lo contrario,
           en el mismo sitio donde el lector la buscaria. */
        ? 'ATENCIÓN: los datos cambiaron después del último cálculo, así que los resultados de ' +
          'este reporte NO salen de estas mediciones. Vuelve a calcular antes de usarlo.'
        : 'Los cálculos de este reporte salen exactamente de estos datos.') + '</p>';
    $('printAnnex').innerHTML = h;
  }

  /* ------------------------------------------------------------------ *
   * Arranque
   * ------------------------------------------------------------------ */
  document.addEventListener('DOMContentLoaded', function () {
    initTheme();
    trackHeaderHeight();
    initMethods();
    initTabs();
    if (window.MSAGuide) {
      MSAGuide.init();
      $('guideBtn').addEventListener('click', MSAGuide.toggle);
    }
    renderNameInputs();
    renderStudyName();
    $('studyName').addEventListener('input', renderStudyName);
    CONFIG_FIELDS.forEach(function (f) {
      $(f.id).addEventListener('input', validateConfig);
    });
    /* Cambiar las categorías rehace el desplegable de rechazo, la tabla de
       estándar y las celdas de captura: las tres muestran la misma lista. */
    if ($('categories')) {
      renderRejectOptions();
      $('categories').addEventListener('input', function () {
        renderRejectOptions();
        if (isAttribute() && !$('captureSection').hidden) {
          buildDataTable(true);
          validateLive();
        }
      });
    }
    ['numOperators', 'numParts'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        if (validateConfig()) renderNameInputs();
      });
    });
    // Las casillas se rehacen al cambiar el tamaño; el contenedor no.
    wireNamePaste($('operatorNames'), 'operators');
    wireNamePaste($('partNames'), 'parts');
    $('generateBtn').addEventListener('click', function () { buildDataTable(true); });
    /* Capacidad en una columna: el formato elegido se refleja en <html> para
       que el CSS esconda lo que no aplica. Mediciones y tamano de subgrupo
       fijan cuantos subgrupos salen. */
    $('capFormat').addEventListener('change', function () {
      syncCapFormat();
      if (columnMode()) {   // de la rejilla a una columna: mismo estudio, otra forma
        var n0 = parseInt($('numReplicates').value, 10) || 1;
        $('numMeasurements').value = (parseInt($('numParts').value, 10) || 0) * n0;
        setSubgroupSize(n0);
      }
      capDerive(true);
      if (!$('captureSection').hidden) buildDataTable(true);
    });
    $('numMeasurements').addEventListener('input', function () { capDerive(true); });
    $('subgroupSize').addEventListener('change', function () { capDerive(true); });
    syncCapFormat();
    $('calcBtn').addEventListener('click', function () {
      clearTimeout(attentionTimer); $('calcBtn').classList.remove('attention'); calculate();
    });
    $('recalcBtn').addEventListener('click', calculate);
    $('staleRecalcBtn').addEventListener('click', calculate);
    $('demoBtn').addEventListener('click', loadDemo);
    // El estado vacío ofrece las mismas dos salidas que la barra.
    $('emptyDemoBtn').addEventListener('click', loadDemo);
    $('emptyImportBtn').addEventListener('click', function () { $('importFile').click(); });
    $('clearDataBtn').addEventListener('click', clearData);
    $('resetBtn').addEventListener('click', resetAll);
    $('exportCsvBtn').addEventListener('click', exportCSV);
    $('printBtn').addEventListener('click', function () { preparePrint(); window.print(); });
    // Ctrl+P también debe salir como reporte, no como pantallazo de la app.
    window.addEventListener('beforeprint', preparePrint);
    window.addEventListener('afterprint', restoreAfterPrint);
    $('importBtn').addEventListener('click', function () { $('importFile').click(); });
    $('importFile').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) importFile(e.target.files[0]);
      e.target.value = '';
    });
    ['alpha', 'interactionMode', 'svMultiplier', 'fDenominator', 'lsl', 'usl', 'tolerance', 'processMean', 'historicalSigma', 'confLevel',
     'withinMethod', 'target', 'lslKind', 'uslKind', 'capConf']
      .forEach(function (id) {
        $(id).addEventListener('change', function () { if (state.result) calculate(); });
      });
  });
})();
