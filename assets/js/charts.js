/* ============================================================================
 * charts.js - Las graficas del estudio, sobre Chart.js: ocho en el metodo
 * cruzado, cinco en el anidado (ver render).
 * Sin redondeo de los datos antes de graficar (el VBA redondeaba a 4 dp).
 * ==========================================================================*/
(function (global) {
  'use strict';

  var DEFAULT_PALETTE = ['#0b5cad', '#b3261e', '#1c7a4a', '#9a6206', '#6b3fa0', '#0f7c8a', '#a34a7f'];
  var PALETTE = DEFAULT_PALETTE.slice();
  /* La grafica de Componentes de variacion NO sigue a la paleta del tema: sus
     barras son siempre azul (% Contribucion) y rojo (% Study Variation), con el
     ambar del semaforo para % Tolerance. Es un requisito tecnico, no estetico:
     esos colores se cotejan contra reportes anteriores y contra Minitab. */
  var COMPONENT_COLORS = ['#0b5cad', '#b3261e'];
  /* Un color por operador (rediseño de gráficas, 6-dic-2026): azul, naranja y
     verde azulado difieren en tono y en claridad, asi que tambien se separan
     impresos en gris. Del cuarto en adelante, morado, rosa y verde olivo. */
  var OP_COLORS = ['#2563eb', '#d97706', '#0f766e', '#7c3aed', '#be185d', '#4d7c0f'];
  /* Rotulos de limites con los decimales que pide el rango de la carta. */
  function limFmt(vals) {
    var f = vals.filter(isFinite), span = Math.max.apply(null, f) - Math.min.apply(null, f);
    var d = span > 0 ? Math.max(0, Math.ceil(-Math.log10(span / 5))) + 2 : 3;
    return function (v) { return isFinite(v) ? (v === 0 ? '0' : Number(v).toFixed(d)).replace('-', '−') : '-'; };
  }
  function opColor(i) { return OP_COLORS[i % OP_COLORS.length]; }
  var LIMIT_GRAY = '#57534e', CENTER_GRAY = '#a8a29e';
  var registry = {};

  /* La hoja de estilo puede sustituir la paleta con --chart-series: una lista
     de colores #rrggbb separada por comas (las series anaden alfa pegando dos
     digitos al final, asi que no se aceptan otros formatos). Sin el token, o
     con un valor que no cumple, queda la paleta de siempre. Se rellena el MISMO
     arreglo para que MSACharts.PALETTE siga apuntando a lo que se dibuja. */
  function syncPalette() {
    var raw = themeVar('--chart-series', '');
    var list = raw ? raw.split(',').map(function (c) { return c.trim(); }) : [];
    var ok = list.length >= 4 && list.every(function (c) { return /^#[0-9a-fA-F]{6}$/.test(c); });
    var src = ok ? list : DEFAULT_PALETTE;
    PALETTE.length = 0;
    Array.prototype.push.apply(PALETTE, src);
  }
  /* '#0b5cad', 0.3 -> 'rgba(11,92,173,.30)': el relleno translucido de las
     cajas, que antes llevaba el azul escrito a mano y no seguia a la paleta. */
  function rgba(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  /* Lee los tokens de color del tema activo (claro/oscuro), para que las
     graficas de Chart.js (que no entienden variables CSS) sigan legibles
     al cambiar de tema. */
  function themeVar(name, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name);
    v = v && v.trim();
    return v || fallback;
  }
  function GRID() { return themeVar('--chart-grid', '#e6e9ed'); }
  function TICK() { return themeVar('--chart-tick', '#5a6673'); }
  /* Colores del semaforo AIAG: los mismos tokens que usan las barras HTML de
     "Evaluacion de la variacion", fijos entre tema claro y oscuro porque el
     color codifica el nivel de alerta, no la estetica del tema. */
  function SEM_OK() { return themeVar('--sem-ok', '#2e9e63'); }
  function SEM_WARN() { return themeVar('--sem-warn', '#e0a63a'); }

  /* Plugin: lineas de umbral horizontales al estilo Minitab. Cruzan TODA el
     area de trazado (no solo de la primera a la ultima categoria, como haria
     un dataset de tipo linea) y llevan su rotulo fuera del grafico, a la
     derecha. Se dibujan ANTES de las barras para que la barra sobresalga por
     encima donde se traslapan; el rotulo se dibuja despues, ya fuera del area,
     asi que nunca queda tapado. No son series: no aparecen en la leyenda. */
  var thresholdLines = {
    id: 'thresholdLines',
    beforeDatasetsDraw: function (chart, args, opts) {
      var lines = (opts && opts.lines) || [];
      var area = chart.chartArea, y = chart.scales.y;
      if (!lines.length || !area || !y) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.4;
      lines.forEach(function (ln) {
        var py = y.getPixelForValue(ln.value);
        if (py < area.top || py > area.bottom) return;
        ctx.strokeStyle = ln.color;
        ctx.beginPath();
        ctx.moveTo(area.left, py);
        ctx.lineTo(area.right, py);
        ctx.stroke();
      });
      ctx.restore();
    },
    afterDatasetsDraw: function (chart, args, opts) {
      var lines = (opts && opts.lines) || [];
      var area = chart.chartArea, y = chart.scales.y;
      if (!lines.length || !area || !y) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.font = '10px ' + (themeVar('--sans', '') || 'sans-serif');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      lines.forEach(function (ln) {
        var py = y.getPixelForValue(ln.value);
        if (py < area.top || py > area.bottom) return;
        ctx.fillStyle = ln.color;
        ctx.fillText(ln.label, area.right + 5, py);
      });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(thresholdLines);

  /* Rotulo sobre cada linea de una carta de control (LSC, LC, LIC), dentro
     del area de trazado y pegado al extremo derecho, como en el reporte
     rediseñado: el valor se lee junto a la linea y no en una leyenda aparte.
     Un fondo del color del lienzo evita que un punto lo tape. */
  var limitLabels = {
    id: 'limitLabels',
    afterDatasetsDraw: function (chart, args, opts) {
      var items = (opts && opts.items) || [];
      var area = chart.chartArea, y = chart.scales.y;
      if (!items.length || !area || !y) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.font = '600 10px ' + (themeVar('--sans', '') || 'sans-serif');
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      items.forEach(function (it) {
        if (!isFinite(it.value)) return;
        var py = y.getPixelForValue(it.value);
        if (py < area.top || py > area.bottom) return;
        var w = ctx.measureText(it.text).width, x = area.right - 4, top = Math.max(area.top + 12, py - 2);
        ctx.fillStyle = themeVar('--surface', '#ffffff') || '#ffffff';
        ctx.globalAlpha = 0.85;
        ctx.fillRect(x - w - 3, top - 12, w + 6, 12);
        ctx.globalAlpha = 1;
        ctx.fillStyle = it.color;
        ctx.fillText(it.text, x, top);
      });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(limitLabels);

  /* Rotulos de los limites FUERA del area de trazado, en un margen propio a
     la derecha (layout.padding.right), con una marquita que los une a su
     linea: asi no tapan puntos ni se enciman con ellos. */
  /* Recuadro de texto en la esquina superior izquierda del area de datos:
     las cifras de la prueba que la grafica ilustra (N, AD, p), como JASP. */
  var statBox = {
    id: 'statBox',
    afterDraw: function (chart, args, opts) {
      var lines = opts && opts.lines;
      if (!lines || !lines.length) return;
      var a = chart.chartArea, ctx = chart.ctx;
      ctx.save();
      ctx.font = '10.5px ' + (themeVar('--sans', '') || 'sans-serif');
      var w = 0;
      lines.forEach(function (l) { w = Math.max(w, ctx.measureText(l).width); });
      var x = a.left + 8, y = a.top + 6, lh = 14, pad = 6;
      ctx.fillStyle = themeVar('--surface', '#ffffff') || '#ffffff';
      ctx.globalAlpha = 0.92;
      ctx.fillRect(x, y, w + 2 * pad, lines.length * lh + 2 * pad - 2);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = themeVar('--border', '#d6d3d1') || '#d6d3d1'; ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w + 2 * pad, lines.length * lh + 2 * pad - 2);
      ctx.fillStyle = TICK(); ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      lines.forEach(function (l, i) { ctx.fillText(l, x + pad, y + pad + i * lh); });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(statBox);

  var limitLabelsOut = {
    id: 'limitLabelsOut',
    afterDraw: function (chart, args, opts) {
      var items = (opts && opts.items) || [];
      var area = chart.chartArea, y = chart.scales.y;
      if (!items.length || !area || !y) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.font = '600 10px ' + (themeVar('--sans', '') || 'sans-serif');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      var placed = [];
      items.forEach(function (it) {
        if (!isFinite(it.value)) return;
        var py = y.getPixelForValue(it.value);
        if (py < area.top - 1 || py > area.bottom + 1) return;
        // Dos rotulos muy juntos se separan lo justo para no encimarse.
        var ty = py;
        placed.forEach(function (q) { if (Math.abs(q - ty) < 11) ty = q + (ty >= q ? 11 : -11); });
        placed.push(ty);
        ctx.strokeStyle = it.color; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(area.right, py); ctx.lineTo(area.right + 5, ty); ctx.stroke();
        ctx.fillStyle = TICK();
        ctx.fillText(it.text, area.right + 8, ty);
      });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(limitLabelsOut);

  /* Nota junto a un punto con señal: punto rojo y texto con operador, pieza y
     valor, unido por una linea corta. */
  var pointNotes = {
    id: 'pointNotes',
    afterDatasetsDraw: function (chart, args, opts) {
      var items = (opts && opts.items) || [];
      if (!items.length) return;
      var ctx = chart.ctx, area = chart.chartArea;
      ctx.save();
      ctx.font = '600 10.5px ' + (themeVar('--sans', '') || 'sans-serif');
      ctx.textBaseline = 'middle';
      items.forEach(function (it) {
        var el = chart.getDatasetMeta(it.datasetIndex).data[it.index];
        if (!el) return;
        var w = ctx.measureText(it.text).width;
        // A la derecha si cabe; si no, a la izquierda, pero nunca fuera del area.
        var right = el.x + 26 + w < area.right || el.x - 26 - w < area.left;
        var tx = right ? el.x + 22 : el.x - 22, ty = Math.max(area.top + 8, el.y - 14);
        ctx.strokeStyle = SEM_BAD(); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(el.x, el.y); ctx.lineTo(right ? tx - 3 : tx + 3, ty); ctx.stroke();
        ctx.fillStyle = SEM_BAD();
        ctx.textAlign = right ? 'left' : 'right';
        ctx.fillText(it.text, tx, ty);
      });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(pointNotes);

  /* Valor encima de cada barra, con halo del color del fondo para que se lea
     aunque una linea de referencia pase detras. */
  var barValues = {
    id: 'barValues',
    afterDatasetsDraw: function (chart, args, opts) {
      if (!opts || !opts.enabled) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.font = '9.5px ' + (themeVar('--sans', '') || 'sans-serif');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3;
      ctx.strokeStyle = themeVar('--surface', '#ffffff') || '#ffffff';
      ctx.fillStyle = TICK();
      var placed = [], f = opts.format || function (x) { return x.toFixed(1); };
      /* Si todas las barras de una categoria dan el mismo valor (una
         reproducibilidad nula: 0.0 en las tres bases), se escribe una vez,
         al centro del grupo. */
      var shown = chart.data.datasets.map(function (ds, di) { return !chart.getDatasetMeta(di).hidden; });
      var same = (chart.data.labels || []).map(function (_, i) {
        var ts = chart.data.datasets.filter(function (ds, di) { return shown[di]; })
          .map(function (ds) { var v = ds.data[i]; return v === null || !isFinite(v) ? null : f(v); });
        return ts.length > 1 && ts.every(function (t) { return t !== null && t === ts[0]; });
      });
      var firstShown = shown.indexOf(true);
      chart.data.datasets.forEach(function (ds, di) {
        var meta = chart.getDatasetMeta(di);
        if (meta.hidden) return;
        meta.data.forEach(function (bar, i) {
          var v = ds.data[i];
          if (v === null || !isFinite(v)) return;
          if (same[i] && di !== firstShown) return;
          var t = f(v);
          if (same[i]) {
            var xs = [];
            chart.data.datasets.forEach(function (d2, k) { if (shown[k]) xs.push(chart.getDatasetMeta(k).data[i].x); });
            bar = { x: (Math.min.apply(null, xs) + Math.max.apply(null, xs)) / 2, y: bar.y };
          }
          /* Barras vecinas con valores parecidos encimaban sus rotulos (0.0
             0.0 0.0 en una reproducibilidad nula; 95.9 y 97.9 juntos): el que
             choca con uno ya puesto sube un renglon. */
          var w = ctx.measureText(t).width + 2, ty = bar.y - 3, moved = true;
          while (moved) {
            moved = false;
            placed.forEach(function (q) {
              if (Math.abs(q.x - bar.x) < (q.w + w) / 2 && Math.abs(q.y - ty) < 10) { ty = q.y - 10; moved = true; }
            });
          }
          placed.push({ x: bar.x, y: ty, w: w });
          ctx.strokeText(t, bar.x, ty);
          ctx.fillText(t, bar.x, ty);
        });
      });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(barValues);

  /* Lo mismo para lineas verticales (LSL y USL del histograma): el rotulo va
     arriba, del lado de adentro de la especificacion. */
  var specLabels = {
    id: 'specLabels',
    afterDatasetsDraw: function (chart, args, opts) {
      var items = (opts && opts.items) || [];
      var area = chart.chartArea, x = chart.scales.x;
      if (!items.length || !area || !x) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.font = '600 10px ' + (themeVar('--sans', '') || 'sans-serif');
      ctx.textBaseline = 'top';
      items.forEach(function (it) {
        if (!isFinite(it.value)) return;
        var px = x.getPixelForValue(it.value);
        if (px < area.left || px > area.right) return;
        var w = ctx.measureText(it.text).width, right = it.side === 'left';
        var tx = right ? px - 4 : px + 4;
        ctx.textAlign = right ? 'right' : 'left';
        ctx.fillStyle = themeVar('--surface', '#ffffff') || '#ffffff';
        ctx.globalAlpha = 0.85;
        ctx.fillRect(right ? tx - w - 2 : tx - 2, area.top + 2, w + 4, 12);
        ctx.globalAlpha = 1;
        ctx.fillStyle = it.color;
        ctx.fillText(it.text, tx, area.top + 3);
      });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(specLabels);

  /* Plugin: diagrama de caja. Chart.js no trae boxplot y no vamos a cargar un
     paquete extra (la app corre sin conexion), asi que la caja Q1-Q3 se dibuja
     como barra flotante -el propio Chart.js soporta datos [min, max]- y este
     plugin le agrega encima los bigotes, la mediana, la media y los atipicos.
     El resumen viene en dataset.boxes, en el mismo orden que los datos. */
  var boxWhiskers = {
    id: 'boxWhiskers',
    afterDatasetsDraw: function (chart) {
      var y = chart.scales.y;
      if (!y) return;
      var ctx = chart.ctx;
      chart.data.datasets.forEach(function (ds, di) {
        if (!ds.boxes) return;
        var meta = chart.getDatasetMeta(di);
        if (meta.hidden) return;
        ctx.save();
        ctx.lineWidth = 1.4;
        meta.data.forEach(function (bar, i) {
          var b = ds.boxes[i];
          if (!b) return;
          var wc = Array.isArray(ds.whiskerColor) ? ds.whiskerColor[i] : (ds.whiskerColor || ds.borderColor || '#000');
          ctx.strokeStyle = wc; ctx.fillStyle = wc;
          var x = bar.x, half = (bar.width || 24) / 2;
          function line(x1, y1, x2, y2) {
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
          }
          // bigotes (linea vertical + tope horizontal a media caja)
          line(x, y.getPixelForValue(b.q3), x, y.getPixelForValue(b.whiskerHigh));
          line(x, y.getPixelForValue(b.q1), x, y.getPixelForValue(b.whiskerLow));
          line(x - half / 2, y.getPixelForValue(b.whiskerHigh), x + half / 2, y.getPixelForValue(b.whiskerHigh));
          line(x - half / 2, y.getPixelForValue(b.whiskerLow), x + half / 2, y.getPixelForValue(b.whiskerLow));
          // mediana: linea gruesa de lado a lado de la caja
          ctx.lineWidth = 2;
          line(x - half, y.getPixelForValue(b.median), x + half, y.getPixelForValue(b.median));
          ctx.lineWidth = 1.4;
          // media: circulo relleno, como el marcador de Minitab
          // media: circulo blanco con borde del color de la caja
          ctx.beginPath();
          ctx.arc(x, y.getPixelForValue(b.mean), 3.2, 0, 2 * Math.PI);
          ctx.fillStyle = themeVar('--surface', '#ffffff') || '#ffffff';
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = wc;
          // atipicos: circulos huecos
          b.outliers.forEach(function (v) {
            ctx.beginPath();
            ctx.arc(x, y.getPixelForValue(v), 2.6, 0, 2 * Math.PI);
            ctx.stroke();
          });
        });
        ctx.restore();
      });
    }
  };
  if (global.Chart) global.Chart.register(boxWhiskers);

  /* Plugin: bloques por operador en las cartas R y X-barra. El eje x solo lleva
     la pieza; el operador se marca con una linea punteada entre bloques y su
     nombre arriba, como en Minitab. En el libro de Excel esto no se podia y por
     eso cada punto se rotulaba "Operador A - Pieza 1": el rotulo era tan largo
     que aplastaba la grafica. */
  var operatorBands = {
    id: 'operatorBands',
    beforeDatasetsDraw: function (chart, args, opts) {
      var groups = (opts && opts.groups) || [];
      var area = chart.chartArea, x = chart.scales.x;
      if (groups.length < 2 || !area || !x) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = opts.color || '#9aa4b0';
      for (var i = 1; i < groups.length; i++) {
        var px = (x.getPixelForValue(groups[i - 1].to) + x.getPixelForValue(groups[i].from)) / 2;
        ctx.beginPath();
        ctx.moveTo(px, area.top);
        ctx.lineTo(px, area.bottom);
        ctx.stroke();
      }
      ctx.restore();
    },
    afterDatasetsDraw: function (chart, args, opts) {
      var groups = (opts && opts.groups) || [];
      var area = chart.chartArea, x = chart.scales.x;
      if (!groups.length || !area || !x || opts.noLabels) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.font = '600 10px ' + (themeVar('--sans', '') || 'sans-serif');
      ctx.fillStyle = opts.color || TICK();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      groups.forEach(function (g) {
        var px = (x.getPixelForValue(g.from) + x.getPixelForValue(g.to)) / 2;
        ctx.fillText(g.label, px, area.top - 3);
      });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(operatorBands);

  /* Plugin: barra de intervalo de confianza sobre cada punto o barra. En un
     estudio por atributos el porcentaje solo no alcanza: con 30 piezas, un
     95 % puede significar cualquier cosa entre 80 y 99, y esa diferencia
     cambia la decision. El intervalo se dibuja como un bigote vertical con
     sus dos topes, encima de la barra. */
  var ciWhiskers = {
    id: 'ciWhiskers',
    afterDatasetsDraw: function (chart, args, opts) {
      var ranges = (opts && opts.ranges) || [];
      if (!ranges.length) return;
      var meta = chart.getDatasetMeta(opts.datasetIndex || 0);
      var y = chart.scales.y, area = chart.chartArea;
      if (!meta || !y || !area) return;
      var ctx = chart.ctx;
      ctx.save();
      ctx.strokeStyle = opts.color || TICK();
      ctx.lineWidth = 1.4;
      ranges.forEach(function (r, i) {
        var el = meta.data[i];
        if (!el || r == null || !isFinite(r.lo) || !isFinite(r.hi)) return;
        var x = el.x;
        var top = Math.max(area.top, y.getPixelForValue(r.hi));
        var bot = Math.min(area.bottom, y.getPixelForValue(r.lo));
        var cap = Math.max(4, Math.min(9, (el.width || 20) / 4));
        ctx.beginPath();
        ctx.moveTo(x, top); ctx.lineTo(x, bot);
        ctx.moveTo(x - cap, top); ctx.lineTo(x + cap, top);
        ctx.moveTo(x - cap, bot); ctx.lineTo(x + cap, bot);
        ctx.stroke();
        /* Valor de la barra encima del intervalo, como el valor sobre las
           barras de componentes: arriba de la barra lo cruzaria el bigote. */
        if (opts.values) {
          var v = chart.data.datasets[opts.datasetIndex || 0].data[i];
          if (v !== null && isFinite(v)) {
            ctx.save();
            ctx.font = '9.5px ' + (themeVar('--sans', '') || 'sans-serif');
            ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
            ctx.lineWidth = 3; ctx.strokeStyle = themeVar('--surface', '#ffffff') || '#ffffff';
            ctx.fillStyle = TICK();
            var t = v.toFixed(1) + ' %';
            ctx.strokeText(t, x, top - 3); ctx.fillText(t, x, top - 3);
            ctx.restore();
          }
        }
      });
      ctx.restore();
    }
  };
  if (global.Chart) global.Chart.register(ciWhiskers);



  function destroyAll() {
    Object.keys(registry).forEach(function (k) {
      if (registry[k]) { registry[k].destroy(); registry[k] = null; }
    });
  }

  /* Resolucion del lienzo. Chart.js pinta un mapa de pixeles: con la
     densidad de la pantalla (1 en muchos monitores) las lineas finas salen
     borrosas, y al imprimir esa imagen se escala y pierde nitidez. Se pinta
     al menos al doble, y al triple mientras se prepara la impresion. */
  function pixelRatio() {
    var printing = global.document && document.documentElement.classList.contains('printing');
    return Math.max(printing ? 3 : 2, (global.devicePixelRatio || 1));
  }
  function resizeAll() {
    var dpr = pixelRatio();
    Object.keys(registry).forEach(function (k) {
      var c = registry[k];
      if (!c) return;
      if (c.options.devicePixelRatio !== dpr) { c.options.devicePixelRatio = dpr; c.update('none'); }
      c.resize();
    });
  }

  function baseOptions(extra) {
    var o = {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      devicePixelRatio: pixelRatio(),
      /* Trazo fino por omision, como el reporte rediseñado. */
      elements: { line: { borderWidth: 1.4 }, point: { radius: 2, hoverRadius: 4, borderWidth: 0 } },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'bottom',
          /* El simbolo de la leyenda es el de la serie: linea (con su guion)
             para las lineas, punto para los puntos, cuadro para las barras. */
          labels: { boxWidth: 20, boxHeight: 8, pointStyleWidth: 20, font: { size: 10.5 }, padding: 10,
                    usePointStyle: true, color: TICK(), generateLabels: legendLabels,
                    // La banda inferior y la superior son una sola cosa en la leyenda.
                    filter: function (item) { return !/\(superior\)$/.test(item.text); } },
          /* Solo se ocultan las series marcadas con toggle (los operadores).
             Las referencias -normal, cero, limites, promedios- no se quitan. */
          onClick: function (e, item, legend) {
            var ds = legend.chart.data.datasets[item.datasetIndex];
            if (ds && ds.toggle) global.Chart.defaults.plugins.legend.onClick.call(this, e, item, legend);
          },
          onHover: function (e, item, legend) {
            var ds = legend.chart.data.datasets[item.datasetIndex];
            var t = e.native && e.native.target;
            if (t) t.style.cursor = ds && ds.toggle ? 'pointer' : 'default';
          },
          onLeave: function (e) { var t = e.native && e.native.target; if (t) t.style.cursor = 'default'; }
        },
        tooltip: { titleFont: { size: 11 }, bodyFont: { size: 11 } }
      },
      scales: {
        /* Pocos rotulos por eje: con uno por subgrupo el eje se volvia una
           regla de numeros. autoSkip deja ~10 en X; Y lleva 5 o 6. */
        x: { grid: { display: false }, border: { color: GRID() },
             ticks: { font: { size: 10 }, color: TICK(), maxRotation: 60, minRotation: 0, autoSkip: true, maxTicksLimit: 12 } },
        y: { grid: { color: GRID(), lineWidth: 0.6 }, border: { display: false },
             ticks: { font: { size: 10 }, color: TICK(), maxTicksLimit: 6 } }
      }
    };
    return merge(o, extra || {});
  }

  /* Iconos de la leyenda. Chart.js dibuja el circulo de la leyenda estirado
     al ancho de la linea, asi que cada simbolo es una imagen SVG propia: se
     escala sin perder nitidez a cualquier DPR (pantalla 2, impresion 3). */
  var ICONS = {};
  function legendIcon(chart, kind, color, dash, lw, fill) {
    var key = [kind, color, dash.join(','), lw, fill].join('|');
    var img = ICONS[key];
    if (!img) {
      var w = kind === 'line' ? 20 : kind === 'rect' ? 12 : 8, h = 8, body;
      if (kind === 'line') {
        body = '<line x1="0" y1="4" x2="20" y2="4" stroke="' + color + '" stroke-width="' + lw + '"' +
          (dash.length ? ' stroke-dasharray="' + dash.join(' ') + '"' : '') + '/>';
      } else if (kind === 'rect') {
        body = '<rect x="0.5" y="0.5" width="11" height="7" fill="' + fill + '" stroke="' + color + '" stroke-width="1"/>';
      } else {
        body = '<circle cx="4" cy="4" r="3.4" fill="' + color + '"/>';
      }
      img = new Image(w, h);
      img.src = 'data:image/svg+xml,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' + body + '</svg>');
      ICONS[key] = img;
    }
    if (!img.complete) img.addEventListener('load', function () { if (chart.ctx) chart.draw(); }, { once: true });
    return img;
  }

  function legendLabels(chart) {
    var items = global.Chart.defaults.plugins.legend.labels.generateLabels(chart);
    var col = function (c) { return Array.isArray(c) ? c[0] : c; };
    items.forEach(function (it) {
      var ds = chart.data.datasets[it.datasetIndex];
      if (!ds) return;
      var t = ds.type || chart.config.type;
      var isBar = t === 'bar';
      var isLine = !isBar && (ds.showLine === true || (t === 'line' && ds.showLine !== false));
      var c = col(ds.borderColor) || col(ds.backgroundColor) || '#57534e';
      if (isLine) {
        it.pointStyle = legendIcon(chart, 'line', c, ds.borderDash || [], Math.max(1.5, ds.borderWidth || 1.4), '');
      } else if (isBar) {
        it.pointStyle = legendIcon(chart, 'rect', c, [], 1, col(ds.backgroundColor) || c);
      } else {
        it.pointStyle = legendIcon(chart, 'circle', col(ds.backgroundColor) || c, [], 0, '');
      }
    });
    return items;
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function merge(a, b) {
    Object.keys(b).forEach(function (k) {
      if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') {
        merge(a[k], b[k]);
      } else { a[k] = b[k]; }
    });
    return a;
  }

  /* --- Una grafica sin datos NO deja su caja puesta ----------------------
   *
   * El estandar de diseno lo dice para las graficas que un metodo no tiene:
   * "no se dibuja un lienzo vacio ni una grafica con una nota de 'no aplica':
   * la grafica NO APARECE. El hueco lo cierra la rejilla sola."
   *
   * `data-methods` en el HTML resuelve ese caso -este METODO no tiene esta
   * grafica- pero no el otro: este ESTUDIO no produjo los datos. Pasaba en
   * "Fuga y falsa alarma", que solo existe con estandar, escala binaria y
   * categoria de rechazo elegida: sin eso quedaba el titulo, el pie y un
   * lienzo en blanco de 300x150, que se lee como una grafica que fallo.
   *
   * Se marca con una clase propia y no con `hidden` a proposito: `hidden` es
   * de `applyMethod`, y dos duenos para la misma propiedad acaban pisandose.
   * --------------------------------------------------------------------- */
  function boxOf(id) {
    var el = document.getElementById(id);
    return el && el.closest ? el.closest('.chart-box') : null;
  }

  /** Esta grafica no se dibuja en este estudio: su caja desaparece. */
  function skip(id) {
    var b = boxOf(id);
    if (b) b.classList.add('chart-empty');
  }

  function make(id, config) {
    var el = document.getElementById(id);
    if (!el) return;
    if (registry[id]) registry[id].destroy();
    registry[id] = new Chart(el.getContext('2d'), config);
    var b = boxOf(id);
    if (b) b.classList.remove('chart-empty');
  }

  /* Quita el prefijo comun de los nombres de pieza ("Pieza 1", "Pieza 2" ->
     "1", "2"). Con 30 puntos en el eje, el nombre completo obliga a girar los
     rotulos y se come la mitad de la grafica; el numero cabe derecho. Si los
     nombres no comparten prefijo, se dejan tal cual. */
  function shortPartLabels(seq, parts) {
    if (parts.length < 2) return seq.slice();
    var first = parts[0], n = first.length;
    parts.forEach(function (p) {
      var i = 0;
      while (i < n && i < p.length && p.charAt(i) === first.charAt(i)) i++;
      n = i;
    });
    var prefix = first.slice(0, n).replace(/[0-9]+$/, '');
    if (!prefix) return seq.slice();
    var ok = parts.every(function (p) { return p.slice(prefix.length).trim() !== ''; });
    if (!ok) return seq.slice();
    return seq.map(function (p) { return p.slice(prefix.length).trim(); });
  }

  /* Cuantas etiquetas de pieza se dejan visibles POR BLOQUE en las cartas R y
     X-barra. Con el tamano que sugiere AIAG (10 piezas) el paso sale en 1 y
     no cambia nada; el limite solo actua en estudios mas grandes. */
  var TARGET_LABELS_PER_BLOCK = 10;

  /* Rotulos del eje x de las cartas R y X-barra, agrupadas por operador
     (operatorGroups). Mostrar CADA pieza amontona el eje en cuanto un
     operador trae mas de ~10 (con 6 operadores x 20 piezas son 120 rotulos
     encimados). Se calcula un paso y se aplica IGUAL en todos los bloques
     -no el autoSkip corriente de Chart.js, que reparte por todo el eje sin
     saber donde empieza cada operador y deja bloques desalineados entre si-,
     siempre dejando ver la primera y la ultima pieza del bloque para que se
     note donde empieza y donde acaba. */
  function blockTickLabels(groups, labels) {
    var maxSize = groups.reduce(function (m, g) { return Math.max(m, g.to - g.from + 1); }, 1);
    var step = Math.max(1, Math.ceil(maxSize / TARGET_LABELS_PER_BLOCK));
    return function (value) {
      var idx = Math.round(value);
      var label = labels[idx];
      if (label === undefined) return '';
      if (step === 1) return label;
      var g = groups.filter(function (grp) { return idx >= grp.from && idx <= grp.to; })[0];
      if (!g) return label;
      return (idx - g.from) % step === 0 || idx === g.to ? label : '';
    };
  }

  /** Titulo del eje x, con el mismo estilo en todas las graficas. */
  function axisTitle(text) {
    return { display: true, text: text, font: { size: 10 }, color: TICK() };
  }

  /** Linea horizontal constante (limite de control). */
  function limitSeries(label, value, n, color, dashed) {
    return {
      label: label, data: new Array(n).fill(value),
      borderColor: color, borderWidth: 1, borderDash: dashed ? [5, 4] : [],
      pointRadius: 0, fill: false, tension: 0, order: 10
    };
  }

  /* Carta R del R&R: un rango sobre el limite superior es una señal de
     repetibilidad y va en rojo, como en las cartas de capacidad. (En la
     X-barra del R&R los puntos fuera de limites son lo esperado: no se
     marcan.) */
  function rSignals(series, rc) {
    var colors = rc.values.map(function (v) { return v !== null && v > rc.ucl ? SEM_BAD() : series.borderColor; });
    series.pointBackgroundColor = colors; series.pointBorderColor = colors;
    series.pointRadius = rc.values.map(function (v) { return v !== null && v > rc.ucl ? 4 : 2; });
    return series;
  }

  /* Imagen de una grafica a un tamaño dado, para el reporte impreso. Se
     redibuja a ese tamaño, se toma la imagen y se devuelve a su caja. */
  /* Copia de la grafica a un tamano fijo, para el reporte impreso. Devuelve
     un <canvas> y no una imagen: una <img> con data URL todavia no esta
     decodificada cuando el navegador arma la vista de impresion, y la primera
     vez salian las figuras en blanco. Un canvas ya tiene sus pixeles al
     insertarlo. */
  function snapshot(id, w, h) {
    var c = registry[id];
    if (!c) return null;
    var dpr = c.options.devicePixelRatio;
    c.options.devicePixelRatio = 3;
    c.resize(w, h);
    var out = document.createElement('canvas');
    out.width = c.canvas.width; out.height = c.canvas.height;
    out.getContext('2d').drawImage(c.canvas, 0, 0);
    c.options.devicePixelRatio = dpr;
    c.resize();
    return out;
  }

  /* Un tramo por operador: cada dataset trae sus valores y null en los demas
     bloques, asi la linea no salta de un operador al siguiente. Los limites
     (order 10) se dibujan detras de los datos. */
  function operatorSeries(groups, values, label) {
    return groups.map(function (g, gi) {
      var s = pointSeries(label + ' · ' + g.label, values.map(function (v, i) { return i >= g.from && i <= g.to ? v : null; }), opColor(gi));
      s.spanGaps = false; s.order = 0;
      return s;
    });
  }

  function pointSeries(label, values, color) {
    return {
      label: label, data: values, borderColor: color, backgroundColor: color,
      borderWidth: 1.4, pointRadius: 2, pointHoverRadius: 4, fill: false, tension: 0
    };
  }

  /* Decide cuantos decimales necesita el eje para no repetir etiquetas.
     El VBA fijaba "0.0" y mostraba 0.2, 0.2, 0.3, 0.3 en datos de 3-4 dp. */
  function tickFormatter(values) {
    var finite = values.filter(function (v) { return isFinite(v); });
    if (!finite.length) return function (v) { return v; };
    var span = Math.max.apply(null, finite) - Math.min.apply(null, finite);
    var mag = Math.max(Math.abs(Math.max.apply(null, finite)), Math.abs(Math.min.apply(null, finite)));
    /* Decimales justos para un paso de ~1/5 del rango: 10.025, no 10.0250. */
    var digits = span > 0 ? Math.max(0, Math.ceil(-Math.log10(span / 5))) : (mag > 0 ? 3 : 0);
    digits = Math.min(8, digits);
    return function (v) { return Number(v).toFixed(digits); };
  }

  /* ---------------------------------------------------------------------- *
   * render(result) - dibuja las graficas a partir del objeto de compute()
   *
   * Ocho en el metodo cruzado. En el anidado son cinco: se van la de
   * interaccion, el promedio por pieza y los rangos por pieza, porque las tres
   * cruzan operadores sobre una misma pieza y ahi ninguna pieza la miden dos
   * operadores. El motor anidado simplemente no publica esas series, asi que
   * la condicion es "si el dato existe", no "si el metodo es tal".
   *
   * La barra "Evaluacion de la variacion" no vive aqui: es un widget HTML/CSS
   * (ver renderEvalBars en app.js), no una grafica de Chart.js.
   * ---------------------------------------------------------------------- */
  function render(result) {
    var ch = result.charts;
    syncPalette();
    // Las graficas que este metodo no dibuja no pueden quedarse en pantalla
    // con los datos del metodo anterior.
    destroyAll();
    /* Atributos publica otras series -concordancias con su intervalo, no
       componentes de varianza-, asi que tiene su propio juego de graficas. */
    if (result.model === 'attribute') return renderAttribute(result);
    if (result.model === 'capability') return renderCapability(result);
    if (result.model === 'distribution') return renderDistribution(result);
    var comps = {};
    result.components.forEach(function (c) { comps[c.key] = c; });

    /* 1. Componentes de variacion (barras agrupadas) */
    var order = ['grr', 'rep', 'repro', 'part'];
    var names = { grr: 'Total Gage R&R', rep: 'Repetibilidad', repro: 'Reproducibilidad', part: 'Pieza a pieza' };
    var labels1 = order.map(function (k) { return names[k]; });
    var ds1 = [
      { label: '% Contribución', data: order.map(function (k) { return 100 * comps[k].pctContribution; }),
        backgroundColor: COMPONENT_COLORS[0], barPercentage: 0.86, categoryPercentage: 0.78 },
      { label: '% Study Variation', data: order.map(function (k) { return 100 * comps[k].pctStudyVar; }),
        backgroundColor: COMPONENT_COLORS[1], barPercentage: 0.86, categoryPercentage: 0.78 }
    ];
    if (result.tolerance) {
      // Ambar del semaforo, no el cafe de la paleta general: el color de esta
      // barra es el mismo en tema claro y oscuro.
      ds1.push({ label: '% Tolerance', data: order.map(function (k) { return 100 * comps[k].pctTolerance; }),
                 backgroundColor: SEM_WARN(), barPercentage: 0.86, categoryPercentage: 0.78 });
    }
    make('chartComponents', {
      type: 'bar',
      data: { labels: labels1, datasets: ds1 },
      options: baseOptions({
        // Espacio a la derecha para los rotulos "10 %" y "30 %" de los umbrales.
        layout: { padding: { right: 38, top: 24 } },
        scales: {
          y: { beginAtZero: true, ticks: { callback: function (v) { return v + ' %'; } } }
        },
        plugins: {
          legend: { labels: { boxWidth: 10, boxHeight: 10 } },
          barValues: { enabled: true },
          tooltip: { callbacks: { label: function (c) {
            return c.dataset.label + ': ' + c.parsed.y.toFixed(2) + ' %'; } } },
          // Criterio AIAG: 10 % (verde) y 30 % (ambar), como rotulos
          // indicadores; no son series, por eso no van en la leyenda.
          thresholdLines: { lines: [
            { value: 10, label: '10 %', color: SEM_OK() },
            { value: 30, label: '30 %', color: SEM_WARN() }
          ] }
        }
      })
    });

    /* 2. Carta R por operador */
    // El eje se recorta contra la lista completa de nombres de pieza: la
    // comparte el cruzado (10 piezas) y la trae aparte el anidado (una por
    // celda, sin repetir entre operadores).
    var allPartNames = ch.partMeans ? ch.partMeans.labels : ch.allParts;
    var partAxis = shortPartLabels(ch.partSequence, allPartNames);
    var bandOptions = {
      layout: { padding: { top: 14 } },
      plugins: { operatorBands: { groups: ch.operatorGroups } },
      scales: { x: {
        title: axisTitle('Pieza'),
        // autoSkip queda apagado: el paso lo decide blockTickLabels (igual en
        // todos los bloques), no el reparto parejo de Chart.js sobre todo el
        // eje, que no sabe donde empieza cada operador.
        ticks: { maxRotation: 0, autoSkip: false }
      } }
    };
    // blockTickLabels() devuelve una funcion, y clone() -mas abajo- clona
    // bandOptions por JSON, que no conserva funciones: se agrega aparte,
    // igual que ya se hace con el callback del eje y.
    var partTickCallback = blockTickLabels(ch.operatorGroups, partAxis);
    var nestedModel = result.model === 'nested';
    /* El eje X solo nombra al operador, al centro de su bloque. */
    var opTick = function (v, idx) {
      var g = ch.operatorGroups.filter(function (gg) { return idx === Math.floor((gg.from + gg.to) / 2); })[0];
      return g ? g.label : '';
    };
    var blockTitle = 'Operador (' + (nestedModel ? 'lotes' : 'piezas') + ' en orden dentro de cada bloque)';
    /* Nombre corto del operador para la nota de señal ("B" en vez de
       "Operador B" cuando todos comparten el prefijo). */
    var opShort = shortPartLabels(ch.operatorGroups.map(function (g) { return g.label; }),
                                  ch.operatorGroups.map(function (g) { return g.label; }));
    if (ch.rChart.available) {
      var n = ch.labels.length, rc = ch.rChart;
      var rSets = operatorSeries(ch.operatorGroups, rc.values, 'Rango');
      var fmtR = limFmt(rc.values.concat([rc.ucl, rc.lcl]));
      var notes = [];
      rSets.forEach(function (ds, gi) {
        ds.pointBackgroundColor = ds.data.map(function (v) { return v !== null && v > rc.ucl ? SEM_BAD() : ds.borderColor; });
        ds.pointBorderColor = ds.pointBackgroundColor;
        ds.pointRadius = ds.data.map(function (v) { return v !== null && v > rc.ucl ? 4.5 : 2; });
        ds.data.forEach(function (v, i) {
          if (v !== null && v > rc.ucl) notes.push({ datasetIndex: gi, index: i,
            text: opShort[gi] + ' / ' + (nestedModel ? 'lote ' : 'pieza ') + partAxis[i] + ': ' + fmtR(v) });
        });
      });
      make('chartR', {
        type: 'line',
        data: {
          labels: partAxis,
          datasets: rSets.concat([
            limitSeries('LSC', rc.ucl, n, LIMIT_GRAY, true),
            limitSeries('R̄', rc.center, n, CENTER_GRAY, false),
            limitSeries('LIC', rc.lcl, n, LIMIT_GRAY, true)
          ])
        },
        options: baseOptions(merge({
          layout: { padding: { top: 14, right: 74 } },
          plugins: {
            legend: { display: false },
            operatorBands: { groups: ch.operatorGroups, noLabels: true },
            limitLabelsOut: { items: [
              { value: rc.ucl, text: 'LSC ' + fmtR(rc.ucl), color: LIMIT_GRAY },
              { value: rc.center, text: 'R̄ ' + fmtR(rc.center), color: CENTER_GRAY },
              { value: rc.lcl, text: 'LIC ' + fmtR(rc.lcl), color: LIMIT_GRAY }
            ] },
            pointNotes: { items: notes },
            tooltip: { callbacks: { title: function (items) { return ch.labels[items[0].dataIndex]; } } }
          },
          scales: {
            x: { title: axisTitle(blockTitle), ticks: { callback: opTick, autoSkip: false, maxRotation: 0 } },
            y: { suggestedMax: Math.max.apply(null, rc.values.filter(isFinite).concat([rc.ucl])) * 1.12,
                 title: axisTitle('Rango'),
                 ticks: { callback: tickFormatter(rc.values.concat([rc.ucl, rc.lcl])) } }
          }
        }, {}))
      });
    }

    /* 3. Carta X-barra por operador */
    if (ch.xbarChart.available) {
      var m = ch.labels.length;
      var xc = ch.xbarChart, fmtX = limFmt(xc.values.concat([xc.ucl, xc.lcl]));
      make('chartXbar', {
        type: 'line',
        data: {
          labels: partAxis,
          datasets: operatorSeries(ch.operatorGroups, xc.values, 'Media').concat([
            limitSeries('LSC', xc.ucl, m, LIMIT_GRAY, true),
            limitSeries('LC', xc.center, m, CENTER_GRAY, false),
            limitSeries('LIC', xc.lcl, m, LIMIT_GRAY, true)
          ])
        },
        options: baseOptions(merge({
          layout: { padding: { top: 14, right: 74 } },
          plugins: {
            legend: { display: false },
            operatorBands: { groups: ch.operatorGroups, noLabels: true },
            limitLabelsOut: { items: [
              { value: xc.ucl, text: 'LSC ' + fmtX(xc.ucl), color: LIMIT_GRAY },
              { value: xc.center, text: 'LC ' + fmtX(xc.center), color: CENTER_GRAY },
              { value: xc.lcl, text: 'LIC ' + fmtX(xc.lcl), color: LIMIT_GRAY }
            ] },
            tooltip: { callbacks: { title: function (items) { return ch.labels[items[0].dataIndex]; } } }
          },
          scales: {
            x: { title: axisTitle(blockTitle), ticks: { callback: opTick, autoSkip: false, maxRotation: 0 } },
            y: { title: axisTitle(nestedModel ? 'Media por lote' : 'Media por pieza'),
                 ticks: { callback: tickFormatter(xc.values.concat([xc.ucl, xc.lcl])) } }
          }
        }, {}))
      });
    }

    /* 4. Mediciones por operador (diagrama de caja, como el panel de efectos
          principales del reporte de Minitab) */
    var opLabels = ch.byOperator.map(function (o) { return o.operator; });
    var boxes = ch.byOperator.map(function (o) { return o.box; });
    var allByOp = [];
    ch.byOperator.forEach(function (o) { allByOp = allByOp.concat(o.values); });
    make('chartByOperator', {
      type: 'bar',
      data: {
        labels: opLabels,
        datasets: [{
          label: 'Mediciones', boxes: boxes,
          data: boxes.map(function (b) { return b ? [b.q1, b.q3] : [0, 0]; }),
          backgroundColor: opLabels.map(function (o, i) { return rgba(opColor(i), '.18'); }),
          borderColor: opLabels.map(function (o, i) { return opColor(i); }), borderWidth: 1.2, borderSkipped: false,
          whiskerColor: opLabels.map(function (o, i) { return opColor(i); }), barPercentage: 0.5, categoryPercentage: 0.7
        }]
      },
      options: baseOptions({
        plugins: {
          legend: { display: false },
          // Un tooltip por caja: los cinco numeros del resumen, no el par [q1, q3]
          // que Chart.js mostraria de la barra flotante.
          tooltip: { callbacks: { label: function (c) {
            var b = boxes[c.dataIndex], f = tickFormatter(allByOp);
            if (!b) return '';
            return ['Mediana: ' + f(b.median), 'Media: ' + f(b.mean),
                    'Q1: ' + f(b.q1) + '  Q3: ' + f(b.q3),
                    'Bigotes: ' + f(b.whiskerLow) + ' a ' + f(b.whiskerHigh),
                    'Atípicos: ' + b.outliers.length, 'n = ' + b.n];
          } } }
        },
        // La barra solo abarca Q1-Q3, asi que el eje debe estirarse a mano hasta
        // los bigotes y los atipicos; si no, se salen del area de trazado.
        // beginAtZero: false porque en un 'bar' Chart.js ancla el eje en 0 por
        // defecto: con mediciones de ~746 la caja quedaba aplastada en una raya.
        scales: {
          x: { title: axisTitle('Operador') },
          y: {
          beginAtZero: false,
          suggestedMin: Math.min.apply(null, allByOp),
          suggestedMax: Math.max.apply(null, allByOp),
          ticks: { callback: tickFormatter(allByOp) }
        } }
      })
    });

    /* 4a. Mediciones por pieza (Minitab «By Part»), solo cruzado: las
          mediciones de cada pieza en columna, un color por operador, y la
          linea de los promedios de pieza. Lo apretado de cada columna es la
          repetibilidad; que un color quede siempre de un lado, la
          reproducibilidad. */
    if (result.model !== 'nested' && result.residuals && result.residuals.items && ch.partMeans) {
      var pParts = ch.partMeans.labels, pShort = shortPartLabels(pParts, pParts);
      var pOps = [];
      result.residuals.items.forEach(function (q) { if (pOps.indexOf(q.operator) < 0) pOps.push(q.operator); });
      var pAll = result.residuals.items.map(function (q) { return q.value; });
      var bySets = pOps.map(function (op, oi) {
        return { type: 'scatter', label: op, order: 1, toggle: true,
          data: result.residuals.items.filter(function (q) { return q.operator === op; })
            .map(function (q) { return { x: pParts.indexOf(q.part), y: q.value }; }),
          backgroundColor: rgba(opColor(oi), '.75'), borderColor: opColor(oi), pointRadius: 2.6, pointHoverRadius: 4 };
      });
      bySets.push({ type: 'line', label: 'Promedio de la pieza', order: 2,
        data: ch.partMeans.values.map(function (v, i) { return { x: i, y: v }; }),
        borderColor: '#44403c', backgroundColor: '#1c1917', borderWidth: 1.2, pointRadius: 3, fill: false });
      make('chartByPart', {
        type: 'scatter',
        data: { datasets: bySets },
        options: baseOptions({
          plugins: { legend: { position: 'top', align: 'start' } },
          scales: {
            x: { type: 'linear', min: -0.5, max: pParts.length - 0.5, title: axisTitle('Pieza'),
                 afterBuildTicks: function (axis) { axis.ticks = pParts.map(function (_, i) { return { value: i }; }); },
                 ticks: { callback: function (v) { return pShort[v] || ''; }, autoSkip: false, maxRotation: 0 } },
            y: { title: axisTitle('Medición'), ticks: { callback: tickFormatter(pAll) } }
          }
        })
      });
    } else { skip('chartByPart'); }

    /* 4b. Rangos por operador y por pieza (Test-Retest Ranges de Minitab):
          los mismos rangos de la carta R, agrupados para ver quien repite peor
          y que pieza cuesta mas medir. */
    rangeChart('chartRangesByOperator', ch.rangesByOperator, 'Operador', false, ch);
    rangeChart('chartRangesByPart', ch.rangesByPart, 'Pieza', true, ch);

    /* 5. Promedio de medicion por pieza. Solo cruzado: en el anidado cada punto
          seria una pieza de un solo operador, que es lo que ya muestra la carta
          X-barra con sus bloques. */
    if (ch.partMeans) make('chartPartMeans', {
      type: 'line',
      data: {
        labels: shortPartLabels(ch.partMeans.labels, ch.partMeans.labels),
        datasets: [(function () {
          var d = pointSeries('Promedio por pieza', ch.partMeans.values, '#44403c');
          d.backgroundColor = '#1c1917'; d.pointRadius = 3; return d;
        })()].concat(ch.xbarChart && ch.xbarChart.available
          ? [limitSeries('Media general', ch.xbarChart.center, ch.partMeans.values.length, CENTER_GRAY, false)] : [])
      },
      options: baseOptions({
        layout: { padding: { right: 74 } },
        plugins: { legend: { display: false },
                   limitLabelsOut: { items: ch.xbarChart && ch.xbarChart.available ? [
                     { value: ch.xbarChart.center, text: 'Media ' + limFmt(ch.partMeans.values)(ch.xbarChart.center), color: CENTER_GRAY }] : [] },
                   tooltip: { callbacks: { title: function (items) {
                     return ch.partMeans.labels[items[0].dataIndex]; } } } },
        scales: {
          x: { title: axisTitle('Pieza'), ticks: { maxRotation: 0, autoSkip: false } },
          y: { title: axisTitle('Promedio'), ticks: { callback: tickFormatter(ch.partMeans.values) } }
        }
      })
    });

    /* 7 y 8. Residuos (fase 1). Van antes de la interaccion porque esa sale
          antes de tiempo en el anidado. */
    renderResiduals(result);

    /* 6. Interaccion operador × pieza. Solo cruzado: el diseno anidado no la
          puede estimar porque ninguna pieza la miden dos operadores. */
    if (!ch.interaction) return;
    var allInter = [];
    ch.interaction.series.forEach(function (s) { allInter = allInter.concat(s.values); });
    make('chartInteraction', {
      type: 'line',
      data: {
        labels: shortPartLabels(ch.interaction.parts, ch.interaction.parts),
        datasets: ch.interaction.series.map(function (s, i) {
          var ds = pointSeries(s.operator, s.values, opColor(i));
          ds.borderWidth = 1.6; ds.toggle = true;
          return ds;
        })
      },
      options: baseOptions({
        plugins: {
          legend: { position: 'top', align: 'start' },
          tooltip: { callbacks: { title: function (items) {
          return ch.interaction.parts[items[0].dataIndex]; } } } },
        scales: {
          x: { title: axisTitle('Pieza'), ticks: { maxRotation: 0, autoSkip: false } },
          y: { ticks: { callback: tickFormatter(allInter) } }
        }
      })
    });
  }

  /* --- Capacidad (fase 2): cartas de control, histograma y probabilidad ---
     Las cartas van en el orden de tiempo de la captura, con sus limites y los
     puntos con senal en rojo. El histograma va sobre un eje lineal para poder
     poner LSL, USL y las dos curvas normales en la misma escala. */
  function SEM_BAD() { return themeVar('--sem-bad', '#d1453b'); }

  function controlChart(id, c, valueLabel, xTitle) {
    var n = c.values.length;
    var labels = c.labels.map(function (l, i) { return String(i + 1); });
    var bad = {};
    (c.signals || []).forEach(function (s) { bad[s.index] = true; });
    var colors = c.values.map(function (v, i) { return bad[i] ? SEM_BAD() : PALETTE[0]; });
    var radius = c.values.map(function (v, i) { return bad[i] ? 4 : 2; });
    var series = pointSeries(valueLabel, c.values, PALETTE[0]);
    series.pointBackgroundColor = colors; series.pointBorderColor = colors; series.pointRadius = radius;
    series.spanGaps = true;
    var finite = c.values.filter(function (v) { return v !== null; }).concat([c.ucl, c.lcl]);
    /* Rotulos de los limites con un decimal mas que el eje: 10.021, no 10.0209 ni 0.0604604. */
    var fmtL = (function () {
      var span = Math.max.apply(null, finite) - Math.min.apply(null, finite);
      var d = span > 0 ? Math.max(0, Math.ceil(-Math.log10(span / 5))) + 1 : 3;
      return function (v) { return isFinite(v) ? (v === 0 ? '0' : Number(v).toFixed(d)) : '-'; };
    })();
    /* Mismo criterio que las cartas de R&R: limites en gris detras de los
       datos, rotulados con su valor en un margen propio a la derecha (dentro
       del area el de LC caia sobre los puntos), y cada punto fuera de los
       limites en rojo con su nota. */
    series.order = 0;
    var notes = [];
    (c.signals || []).forEach(function (s) {
      if (s.test === 1) notes.push({ datasetIndex: 0, index: s.index,
        text: (xTitle === 'Número de medición' ? 'Medición ' : 'Subgrupo ') + (s.index + 1) + ': ' + fmtL(c.values[s.index]) });
    });
    make(id, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          series,
          limitSeries('LSC', c.ucl, n, LIMIT_GRAY, true),
          limitSeries('LC', c.center, n, CENTER_GRAY, false),
          limitSeries('LIC', c.lcl, n, LIMIT_GRAY, true)
        ]
      },
      options: baseOptions({
        layout: { padding: { top: 10, right: 74 } },
        plugins: {
          legend: { display: false },
          limitLabelsOut: { items: [
            { value: c.ucl, text: 'LSC ' + fmtL(c.ucl), color: LIMIT_GRAY },
            { value: c.center, text: 'LC ' + fmtL(c.center), color: CENTER_GRAY },
            { value: c.lcl, text: 'LIC ' + fmtL(c.lcl), color: LIMIT_GRAY }
          ] },
          pointNotes: { items: notes.slice(0, 3) },
          tooltip: { callbacks: {
          title: function (items) { return c.labels[items[0].dataIndex]; },
          afterBody: function (items) {
            var i = items[0].dataIndex, out = [];
            (c.signals || []).forEach(function (s) {
              if (s.index === i) out.push(s.test === 1 ? 'Señal: fuera de los límites' : 'Señal: racha del mismo lado');
            });
            return out;
          } } } },
        scales: {
          x: { title: axisTitle(xTitle || 'Subgrupo, en orden de tiempo'), ticks: { autoSkip: true, maxRotation: 0 } },
          y: { title: axisTitle(valueLabel), ticks: { callback: tickFormatter(finite) } }
        }
      })
    });
  }

  function fmt6(v) { return isFinite(v) ? String(Number(v.toPrecision(6))) : '-'; }

  function normalPdf(x, mu, s) { return Math.exp(-0.5 * Math.pow((x - mu) / s, 2)) / (s * Math.sqrt(2 * Math.PI)); }

  function renderCapability(result) {
    var ch = result.charts;
    var isI = ch.kind === 'I-MR';
    var xT = isI ? 'Número de medición' : 'Subgrupo, en orden de tiempo';
    controlChart('chartCapLocation', ch.location, isI ? 'Medición' : 'Promedio', xT);
    controlChart('chartCapDispersion', ch.dispersion, isI ? 'Rango móvil' : ch.kind === 'Xbar-S' ? 'Desviación' : 'Rango', xT);

    /* Histograma */
    var v = ch.values.slice().sort(function (a, b) { return a - b; });
    var N = v.length, lsl = result.spec.lsl, usl = result.spec.usl;
    var lo = v[0], hi = v[N - 1];
    var k = Math.max(5, Math.min(25, Math.ceil(Math.sqrt(N))));
    var width = (hi - lo) / k || Math.abs(lo) * 0.01 || 1;
    var bins = [];
    for (var b = 0; b < k; b++) bins.push({ x0: lo + b * width, x1: lo + (b + 1) * width, n: 0 });
    v.forEach(function (x) { var i = Math.min(k - 1, Math.floor((x - lo) / width)); bins[i].n++; });
    var xMin = Math.min(lo, lsl === null ? lo : lsl), xMax = Math.max(hi, usl === null ? hi : usl);
    var pad = (xMax - xMin) * 0.08 || width;
    xMin -= pad; xMax += pad;
    var curve = function (s) {
      var pts = [];
      for (var i = 0; i <= 80; i++) {
        var x = xMin + (xMax - xMin) * i / 80;
        pts.push({ x: x, y: N * width * normalPdf(x, result.mean, s) });
      }
      return pts;
    };
    var yMax = Math.max.apply(null, bins.map(function (q) { return q.n; }).concat(
      [N * width * normalPdf(result.mean, result.mean, Math.min(result.sigmaWithin, result.sigmaOverall))])) * 1.1;
    yMax = Math.ceil(yMax);
    var sets = [{
      type: 'bar', label: 'Mediciones',
      data: bins.map(function (q) { return { x: (q.x0 + q.x1) / 2, y: q.n }; }),
      backgroundColor: PALETTE[0] + '66', borderColor: PALETTE[0], borderWidth: 1,
      barPercentage: 1, categoryPercentage: 1, grouped: false
    }, {
      type: 'line', label: 'Normal con σ dentro', data: curve(result.sigmaWithin),
      borderColor: PALETTE[1], borderWidth: 1.6, pointRadius: 0, fill: false, tension: 0.3
    }, {
      type: 'line', label: 'Normal con σ total', data: curve(result.sigmaOverall),
      borderColor: PALETTE[2], borderWidth: 1.6, borderDash: [5, 4], pointRadius: 0, fill: false, tension: 0.3
    }];
    if (lsl !== null) sets.push({ type: 'line', label: 'LSL = ' + fmt6(lsl), data: [{ x: lsl, y: 0 }, { x: lsl, y: yMax }],
      borderColor: SEM_BAD(), borderWidth: 1.6, pointRadius: 0, fill: false });
    if (usl !== null) sets.push({ type: 'line', label: 'USL = ' + fmt6(usl), data: [{ x: usl, y: 0 }, { x: usl, y: yMax }],
      borderColor: SEM_BAD(), borderWidth: 1.6, pointRadius: 0, fill: false });
    make('chartCapHistogram', {
      type: 'bar',
      data: { datasets: sets },
      options: baseOptions({
        interaction: { mode: 'nearest', intersect: false },
        plugins: {
          /* LSL y USL se rotulan sobre su línea; la leyenda queda para las curvas. */
          legend: { labels: { filter: function (it) { return !/^(LSL|USL) =/.test(it.text); } } },
          specLabels: { items: [
            lsl === null ? null : { value: lsl, text: 'LSL ' + fmt6(lsl), color: SEM_BAD(), side: 'right' },
            usl === null ? null : { value: usl, text: 'USL ' + fmt6(usl), color: SEM_BAD(), side: 'left' }
          ].filter(Boolean) },
          tooltip: { callbacks: { label: function (item) {
          if (item.datasetIndex !== 0) return item.dataset.label;
          var q = bins[item.dataIndex];
          return q.n + ' mediciones entre ' + fmt(q.x0) + ' y ' + fmt(q.x1);
        } } } },
        scales: {
          x: { type: 'linear', min: xMin, max: xMax, offset: false, title: axisTitle('Medición'),
               ticks: { callback: tickFormatter([xMin, xMax]) } },
          y: { beginAtZero: true, max: yMax, title: axisTitle('Frecuencia'), ticks: { precision: 0 } }
        }
      })
    });

    /* Banda de confianza al 95 % de la recta normal, como la dibuja JASP:
       si un punto cae fuera, ese tramo de los datos se aparta de la normal
       mas de lo que explica el azar de la muestra. */
    function bandSets(prob) {
      if (!prob || !prob.length) return [];
      var line = function (key, label) {
        return { type: 'line', label: label, data: prob.map(function (q) { return { x: q.theoretical, y: q[key] }; }),
                 borderColor: TICK(), borderWidth: 1, borderDash: [2, 3], pointRadius: 0, fill: false, tension: 0.3 };
      };
      return [line('lo', 'Banda de confianza 95 %'), line('hi', 'Banda de confianza 95 % (superior)')];
    }

    /* Grafica de probabilidad normal de las mediciones */
    var qq = global.MSANormality.qqPoints(ch.values);
    var z0 = qq[0].theoretical, z1 = qq[qq.length - 1].theoretical;
    make('chartCapProbability', {
      type: 'scatter',
      data: { datasets: [{
        type: 'scatter', label: 'Mediciones', data: qq.map(function (q) { return { x: q.theoretical, y: q.value }; }),
        backgroundColor: PALETTE[0], borderColor: PALETTE[0], pointRadius: 2
      }, {
        type: 'line', label: 'Normal de referencia',
        data: [{ x: z0, y: result.mean + result.sigmaOverall * z0 }, { x: z1, y: result.mean + result.sigmaOverall * z1 }],
        borderColor: TICK(), borderWidth: 1.25, borderDash: [5, 4], pointRadius: 0, fill: false
      }].concat(bandSets(result.probability)) },
      options: baseOptions({
        interaction: { mode: 'nearest', intersect: true },
        plugins: { statBox: { lines: isNaN(result.normality.p) ? [] : [
          'N = ' + result.meta.n + '   Media = ' + fmt(result.mean) + '   σ = ' + fmt(result.sigmaOverall),
          'AD = ' + result.normality.a2.toFixed(3) + '   p = ' +
            (result.normality.p < 0.001 ? '< 0.001' : result.normality.p.toFixed(3))] } },
        scales: {
          x: { type: 'linear', title: axisTitle('Cuantil normal teórico'), grid: { display: false } },
          y: { title: axisTitle('Medición'), ticks: { callback: tickFormatter(ch.values) } }
        }
      })
    });
  }

  /* --- Identificacion de distribucion --------------------------------------
     Histograma con la curva del mejor ajuste (y la normal de referencia) y una
     grafica de probabilidad por candidata: cada medicion contra el cuantil del
     modelo ajustado en su rango mediano; sobre la recta, ajuste perfecto. */
  function renderDistribution(r) {
    var v = r.sorted, N = v.length, lo = v[0], hi = v[N - 1];
    var k = Math.max(5, Math.min(25, Math.ceil(Math.sqrt(N))));
    var width = (hi - lo) / k || Math.abs(lo) * 0.01 || 1;
    var bins = [];
    for (var b = 0; b < k; b++) bins.push({ x0: lo + b * width, x1: lo + (b + 1) * width, n: 0 });
    v.forEach(function (x) { var i = Math.min(k - 1, Math.floor((x - lo) / width)); bins[i].n++; });
    var pad = (hi - lo) * 0.12 || width, xMin = lo - pad, xMax = hi + pad;
    if (r.positive && xMin < 0) xMin = 0;
    var byId = {};
    r.candidates.forEach(function (c) { byId[c.id] = c; });
    var best = r.best ? byId[r.best] : null, nrm = byId.normal;
    var curve = function (c) {
      var pts = [];
      for (var i = 0; i <= 120; i++) {
        var x = xMin + (xMax - xMin) * i / 120, d = c.pdf(x);
        pts.push({ x: x, y: isFinite(d) ? N * width * d : null });
      }
      return pts;
    };
    var sets = [{
      type: 'bar', label: 'Mediciones',
      data: bins.map(function (q) { return { x: (q.x0 + q.x1) / 2, y: q.n }; }),
      backgroundColor: PALETTE[0] + '66', borderColor: PALETTE[0], borderWidth: 1,
      barPercentage: 1, categoryPercentage: 1, grouped: false
    }];
    if (best) sets.push({ type: 'line', label: best.name + ' (mejor ajuste)', data: curve(best),
      borderColor: '#1c1917', borderWidth: 1.8, pointRadius: 0, fill: false, tension: 0.3 });
    if (nrm && nrm.pdf && (!best || best.id !== 'normal')) sets.push({ type: 'line', label: 'Normal', data: curve(nrm),
      borderColor: LIMIT_GRAY, borderWidth: 1.4, borderDash: [5, 4], pointRadius: 0, fill: false, tension: 0.3 });
    make('chartDistHist', {
      type: 'bar',
      data: { datasets: sets },
      options: baseOptions({
        interaction: { mode: 'nearest', intersect: false },
        plugins: {
          tooltip: { callbacks: { label: function (item) {
            if (item.datasetIndex !== 0) return item.dataset.label;
            var q = bins[item.dataIndex];
            return q.n + ' mediciones entre ' + fmt(q.x0) + ' y ' + fmt(q.x1);
          } } } },
        scales: {
          x: { type: 'linear', min: xMin, max: xMax, offset: false, title: axisTitle('Medición'),
               ticks: { callback: tickFormatter([xMin, xMax]) } },
          y: { beginAtZero: true, title: axisTitle('Frecuencia'), ticks: { precision: 0 } }
        }
      })
    });

    /* Una grafica chica por candidata, en el orden de la tabla (AIC). */
    var grid = document.getElementById('distProbGrid');
    if (!grid) return;
    Object.keys(registry).forEach(function (id) {
      if (id.indexOf('chartDistProb_') === 0 && registry[id]) { registry[id].destroy(); registry[id] = null; }
    });
    var cands = r.candidates.filter(function (c) { return c.plot; })
      .sort(function (a, b) { return a.aic - b.aic; });
    grid.innerHTML = cands.map(function (c) {
      return '<div class="dist-prob-cell' + (c.id === r.best ? ' best' : '') + '"><h4>' + c.name +
        ' <span>(p ' + (MSADist.pText(c).charAt(0) === '<' ? '' : '= ') + MSADist.pText(c) + ')</span>' +
        (c.id === r.best ? ' <em>mejor ajuste</em>' : '') + '</h4>' +
        '<div class="holder small"><canvas id="chartDistProb_' + c.id + '"></canvas></div></div>';
    }).join('');
    cands.forEach(function (c) {
      var pts = c.plot.filter(function (p) { return isFinite(p.x) && isFinite(p.y); });
      var all = pts.map(function (p) { return p.x; }).concat(pts.map(function (p) { return p.y; }));
      var a = Math.min.apply(null, all), z = Math.max.apply(null, all);
      make('chartDistProb_' + c.id, {
        type: 'scatter',
        data: { datasets: [{
          type: 'scatter', label: 'Mediciones', data: pts,
          backgroundColor: c.fits ? PALETTE[0] : SEM_BAD(), borderColor: c.fits ? PALETTE[0] : SEM_BAD(), pointRadius: 1.8
        }, {
          type: 'line', label: 'Ajuste perfecto', data: [{ x: a, y: a }, { x: z, y: z }],
          borderColor: LIMIT_GRAY, borderWidth: 1.1, borderDash: [5, 4], pointRadius: 0, fill: false
        }] },
        options: baseOptions({
          interaction: { mode: 'nearest', intersect: true },
          plugins: { legend: { display: false } },
          scales: {
            x: { type: 'linear', title: axisTitle('Cuantil del modelo'), grid: { display: false },
                 ticks: { maxTicksLimit: 5, callback: tickFormatter([a, z]) } },
            y: { title: axisTitle('Medición'), ticks: { maxTicksLimit: 5, callback: tickFormatter([a, z]) } }
          }
        })
      });
    });
  }

  /* --- Residuos: grafica normal (Q-Q) y residuos contra ajustados ---------
     Un color por operador, como el resto de las graficas del estudio. No hay
     semaforo: la recta de la Q-Q es la de una normal con la desviacion
     estandar de los residuos, y la de la otra grafica es el cero. */
  function renderResiduals(result) {
    var d = result.residualDiagnosis;
    if (!d || !d.n || !(d.standardError > 0)) { skip('chartResidualQQ'); skip('chartResidualFit'); return; }
    var ops = [];
    d.vsFitted.forEach(function (q) { if (ops.indexOf(q.operator) < 0) ops.push(q.operator); });
    var color = function (op) { return opColor(ops.indexOf(op)); };
    var partWord = result.model === 'nested' ? 'Lote' : 'Pieza';
    var tip = function (pts, xName) {
      return { callbacks: { label: function (item) {
        var p = pts[item.datasetIndex] && pts[item.datasetIndex][item.dataIndex];
        if (!p) return '';
        return [p.operator + ' · ' + partWord + ' ' + p.part,
                xName + ': ' + fmt(item.parsed.x), 'Residuo: ' + fmt(item.parsed.y)];
      } } };
    };

    var qqByOp = ops.map(function (op) { return d.qq.filter(function (q) { return q.operator === op; }); });
    var zs = d.qq.map(function (q) { return q.theoretical; });
    var zMin = Math.min.apply(null, zs), zMax = Math.max.apply(null, zs);
    var qqSets = qqByOp.map(function (pts, i) {
      return { type: 'scatter', label: ops[i], data: pts.map(function (q) { return { x: q.theoretical, y: q.residual }; }),
               backgroundColor: color(ops[i]), borderColor: color(ops[i]), pointRadius: 2, pointHoverRadius: 4, toggle: true };
    });
    qqSets.push({ type: 'line', label: 'Normal de referencia',
      data: [{ x: zMin, y: d.line.intercept + d.line.slope * zMin }, { x: zMax, y: d.line.intercept + d.line.slope * zMax }],
      borderColor: LIMIT_GRAY, borderWidth: 1.1, borderDash: [5, 4], pointRadius: 0, fill: false });
    make('chartResidualQQ', {
      type: 'scatter',
      data: { datasets: qqSets },
      options: baseOptions({
        interaction: { mode: 'nearest', intersect: true },
        plugins: { tooltip: tip(qqByOp, 'Cuantil normal') },
        scales: {
          x: { type: 'linear', title: axisTitle('Cuantil normal teórico'), grid: { display: false } },
          y: { title: axisTitle('Residuo'), ticks: { callback: tickFormatter(d.qq.map(function (q) { return q.residual; })) } }
        }
      })
    });

    var fitByOp = ops.map(function (op) { return d.vsFitted.filter(function (q) { return q.operator === op; }); });
    var fits = d.vsFitted.map(function (q) { return q.fitted; });
    var fMin = Math.min.apply(null, fits), fMax = Math.max.apply(null, fits);
    var fitSets = fitByOp.map(function (pts, i) {
      return { type: 'scatter', label: ops[i], data: pts.map(function (q) { return { x: q.fitted, y: q.residual }; }),
               backgroundColor: color(ops[i]), borderColor: color(ops[i]), pointRadius: 2, pointHoverRadius: 4, toggle: true };
    });
    fitSets.push({ type: 'line', label: 'Cero', data: [{ x: fMin, y: 0 }, { x: fMax, y: 0 }],
      borderColor: CENTER_GRAY, borderWidth: 1.2, pointRadius: 0, fill: false });
    make('chartResidualFit', {
      type: 'scatter',
      data: { datasets: fitSets },
      options: baseOptions({
        interaction: { mode: 'nearest', intersect: true },
        plugins: { tooltip: tip(fitByOp, 'Ajustado') },
        scales: {
          x: { type: 'linear', title: axisTitle('Valor ajustado'), grid: { display: false },
               ticks: { callback: tickFormatter(fits) } },
          y: { title: axisTitle('Residuo'), ticks: { callback: tickFormatter(d.vsFitted.map(function (q) { return q.residual; })) } }
        }
      })
    });
  }

  /* Un grupo por categoria: un punto por cada rango y una linea con el rango
     promedio del grupo. */
  /* Las tres graficas del metodo de atributos. Dos de concordancia -consigo
     mismo y contra el estandar-, con el intervalo de confianza encima y las
     lineas de 80 y 90 %; y una de los dos errores, que no comparten umbral. */
  function renderAttribute(result) {
    var ch = result.charts;

    var agreeChart = function (id, series, label) {
      if (!series.length) { skip(id); return; }
      make(id, {
        type: 'bar',
        data: {
          labels: series.map(function (d) { return d.label; }),
          datasets: [{
            label: label, data: series.map(function (d) { return d.pct; }),
            // Un color por evaluador, el mismo de los operadores en R&R.
            backgroundColor: series.map(function (d, i) { return opColor(i); }),
            borderWidth: 0, barPercentage: 0.6, maxBarThickness: 56
          }]
        },
        options: baseOptions({
          // Margen derecho para los rotulos 90 % y 80 %.
          layout: { padding: { right: 38, top: 18 } },
          scales: {
            y: { min: 0, max: 100, title: axisTitle('% de piezas concordantes') },
            x: { title: axisTitle('Evaluador') }
          },
          plugins: {
            legend: { display: false },
            thresholdLines: { lines: [
              { value: 90, color: SEM_OK(), label: '90 %' },
              { value: 80, color: SEM_WARN(), label: '80 %' }
            ] },
            ciWhiskers: { datasetIndex: 0, color: '#44403c', values: true, ranges: series.map(function (d) {
              return { lo: d.lo, hi: d.hi };
            }) },
            tooltip: { callbacks: { label: function (item) {
              var d = series[item.dataIndex];
              return [label + ': ' + d.pct.toFixed(2) + ' %',
                      'IC 95 %: ' + d.lo.toFixed(1) + ' a ' + d.hi.toFixed(1) + ' %'];
            } } }
          }
        })
      });
    };

    agreeChart('chartWithin', ch.withinAppraiser, 'Consigo mismo');
    agreeChart('chartVsStandard', ch.vsStandard, 'Contra el estándar');

    /* Fuga y falsa alarma solo existen con estandar, escala binaria y una
       categoria de rechazo elegida (F-04: no se elige por el usuario). Sin
       ellas no hay grafica, y la caja se va con ella: el porque ya lo dice el
       aviso del motor y la nota de la Tabla 4, no hace falta un lienzo vacio
       repitiendolo en blanco. */
    if (!ch.errorRates.length || ch.errorRates[0].missRate === null) {
      skip('chartMissRate'); skip('chartFalseAlarm');
    } else {
      /* Una grafica por criterio: la fuga se juzga contra 2 % y la falsa
         alarma contra 5 %. En una sola grafica cada barra quedaba frente a
         un criterio que no es el suyo. */
      var rateChart = function (id, key, label, limit, warn) {
        var vals = ch.errorRates.map(function (d) { return d[key]; });
        make(id, {
          type: 'bar',
          data: {
            labels: ch.errorRates.map(function (d) { return d.label; }),
            datasets: [{ label: label, data: vals,
              backgroundColor: vals.map(function (v, i) { return opColor(i); }),
              borderWidth: 0, barPercentage: 0.6, maxBarThickness: 56 }]
          },
          options: baseOptions({
            layout: { padding: { top: 14, right: 38 } },
            scales: {
              y: { min: 0, title: axisTitle('% de decisiones'),
                   suggestedMax: Math.max.apply(null, vals.concat([warn])) * 1.15,
                   ticks: { callback: function (v) { return v + ' %'; } } },
              x: { title: axisTitle('Evaluador') }
            },
            plugins: {
              legend: { display: false },
              barValues: { enabled: true, format: function (v) { return v.toFixed(1) + ' %'; } },
              // Mismas bandas que las otras graficas: hasta la verde, aceptable;
              // hasta la ambar, condicional; arriba de la ambar, no aceptable.
              thresholdLines: { lines: [{ value: limit, color: SEM_OK(), label: limit + ' %' },
                                        { value: warn, color: SEM_WARN(), label: warn + ' %' }] },
              tooltip: { callbacks: { label: function (c) {
                return label + ': ' + c.parsed.y.toFixed(2) + ' %'; } } }
            }
          })
        });
      };
      rateChart('chartMissRate', 'missRate', 'Error de fuga', 2, 5);
      rateChart('chartFalseAlarm', 'falseAlarmRate', 'Falsa alarma', 5, 10);
    }
  }

  /* Rangos por operador y por pieza: los mismos rangos de la carta R, con el
     color de cada operador, el promedio de cada grupo en linea oscura y R-barra
     y LSC de la carta R como referencia, rotulados en el margen derecho. */
  function rangeChart(id, groups, title, shorten, ch) {
    if (!groups || !groups.length) return;   // el anidado no publica rangesByPart
    var labels = groups.map(function (g) { return g.label; });
    if (shorten) labels = shortPartLabels(labels, labels);
    var byPart = title === 'Pieza';
    var ops = ch.rangesByOperator.map(function (g) { return g.label; });
    var all = [], sets = ops.map(function (op, oi) {
      return { type: 'scatter', label: op, data: [], toggle: byPart, order: 1,
               backgroundColor: rgba(opColor(oi), '.75'), borderColor: opColor(oi), pointRadius: 2.6, pointHoverRadius: 4 };
    });
    groups.forEach(function (g, i) {
      g.values.forEach(function (v, j) {
        if (v === null || !isFinite(v)) return;
        all.push(v);
        // Cada punto en su posicion real del eje: sin desplazamientos para
        // separarlos, que pondrian el punto donde no hay dato.
        sets[byPart ? j : i].data.push({ x: i, y: v });
      });
    });
    var rc = ch.rChart && ch.rChart.available ? ch.rChart : null;
    var fmtR = limFmt(all.concat(rc ? [rc.ucl] : []));
    var n = labels.length;
    var lineAt = function (label, v, color, dashed) {
      return { type: 'line', label: label, data: [{ x: -0.5, y: v }, { x: n - 0.5, y: v }], order: 10,
               borderColor: color, borderWidth: 1, borderDash: dashed ? [5, 4] : [], pointRadius: 0, fill: false };
    };
    sets.push({ type: 'line', label: 'Rango promedio', order: 2,
      data: groups.map(function (g, i) { return { x: i, y: g.mean }; }),
      borderColor: '#44403c', backgroundColor: '#1c1917', borderWidth: 1.4, pointRadius: 3, fill: false });
    if (rc) {
      sets.push(lineAt('LSC', rc.ucl, LIMIT_GRAY, true));
      sets.push(lineAt('R̄', rc.center, CENTER_GRAY, false));
    }
    make(id, {
      type: 'scatter',
      data: { datasets: sets },
      options: baseOptions({
        layout: { padding: { top: 10, right: rc ? 74 : 8 } },
        plugins: {
          legend: byPart ? { position: 'top', align: 'start',
                             labels: { filter: function (it) { return it.text !== 'LSC' && it.text !== 'R̄'; } } }
                         : { display: false },
          limitLabelsOut: { items: rc ? [
            { value: rc.ucl, text: 'LSC ' + fmtR(rc.ucl), color: LIMIT_GRAY },
            { value: rc.center, text: 'R̄ ' + fmtR(rc.center), color: CENTER_GRAY }] : [] }
        },
        interaction: { mode: 'nearest', intersect: true },
        scales: {
          // Eje lineal para poder apilar varios puntos sobre la misma categoria.
          // Las marcas se fijan a mano en 0, 1, 2...: con stepSize sobre un eje
          // que empieza en -0.5, Chart.js las pone en -0.5, 0.5, 1.5... y ningun
          // rotulo caia sobre su grupo.
          x: { type: 'linear', min: -0.5, max: n - 0.5,
               title: axisTitle(title),
               afterBuildTicks: function (axis) {
                 axis.ticks = labels.map(function (_, i) { return { value: i }; });
               },
               ticks: { callback: function (v) { return labels[v] || ''; },
                        autoSkip: false, maxRotation: 0, font: { size: 10 }, color: TICK() } },
          y: { beginAtZero: true, title: axisTitle('Rango'),
               suggestedMax: Math.max.apply(null, all.concat(rc ? [rc.ucl] : [])) * 1.08,
               ticks: { callback: tickFormatter(all) } }
        }
      })
    });
  }

  function fmt(v) {
    if (!isFinite(v)) return '-';
    var a = Math.abs(v);
    if (a === 0) return '0';
    if (a < 1e-4 || a >= 1e6) return v.toExponential(2);
    return String(Number(v.toPrecision(4)));
  }

  global.MSACharts = { render: render, destroyAll: destroyAll, resizeAll: resizeAll, snapshot: snapshot, PALETTE: PALETTE };
})(typeof window !== 'undefined' ? window : globalThis);
