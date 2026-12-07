# Los tres motores de cálculo

Contra qué está validado cada motor y qué decide cada uno. Los tres son módulos
puros —sin DOM, sin librerías— y se pueden importar desde Node o desde otra
herramienta tal cual.

| Motor | Archivo | Qué calcula |
|---|---|---|
| Cruzado | `assets/js/anova.js` | Gage R&R por ANOVA de dos factores con efectos aleatorios |
| Anidado | `assets/js/anova-nested.js` | Gage R&R para pruebas destructivas |
| Atributos | `assets/js/attribute.js` | Concordancia y kappa para inspección pasa / no pasa |
| Diseño | `assets/js/design.js` | Identidad de la pieza y enrutado de método |
| Capacidad | `assets/js/capacidad.js` | Carta de control, estabilidad, Cp, Cpk, Pp, Ppk y PPM; con datos no normales, Ppk por percentiles |
| Distribuciones | `assets/js/distribuciones.js` | Identificación de distribución: ajuste de seis candidatas y Box-Cox, Anderson-Darling y AIC |
| Normalidad | `assets/js/normalidad.js` | Residuos del R&R (gráfica Q-Q, contra ajustados, atípicos) y Anderson-Darling para datos de proceso |

## Motor cruzado

Para medición normal: cada operador mide **las mismas** piezas, y el modelo de
dos factores con efectos aleatorios puede separar repetibilidad,
reproducibilidad e interacción operador × pieza.

### Contra qué se valida

El motor está validado contra el dataset del apéndice del manual **AIAG MSA
4.ª ed.** (10 piezas × 3 operadores × 3 réplicas), el mismo que Minitab
distribuye como `gageaiag.mtw`:

<!-- CIFRAS:INICIO validacion -->
<!-- Generado por tools/build-cifras.js desde datasets/ y tests/.
     No editar a mano: se regenera, y el CI lo verifica con --check. -->

| Cantidad | MSA Toolkit | Minitab publicado |
|---|---|---|
| SC Parte / Operador / Interacción / Repetibilidad | 88.3619 / 3.1673 / 0.3590 / 2.7589 | idem |
| F interacción, p | 0.434, 0.9741 | 0.434, 0.974 |
| % Contribución Gage R&R | 7.76 % | 7.76 % |
| % Study Variation Gage R&R | 27.86 % | 27.86 % |
| NDC | 4 | 4 |
<!-- CIFRAS:FIN validacion -->

## Motor anidado

Para **pruebas destructivas**: medir la pieza la destruye, así que cada operador
mide sus propias piezas de un lote que se supone homogéneo. El diseño no puede
separar la interacción operador × pieza —la reproducibilidad sale como efecto de
operador— y la aplicación lo dice en pantalla en vez de esconderlo.

La identidad de una pieza es aquí el par **operador + pieza**: numerar 1..n las
piezas de cada operador es válido, y la «1» de uno y la «1» de otro se analizan
como dos objetos físicos distintos.

Por lo mismo, el anidado publica **siete gráficas** donde el cruzado publica
diez: allí no hay gráfica de interacción ni agrupaciones por pieza compartida,
porque ninguna pieza la miden dos operadores.

### Contra qué se valida

El dataset publicado de referencia para destructivas está pendiente, pero el
motor anidado **no** se valida contra números inventados: se apoya en una
identidad exacta del ANOVA balanceado. Si se toman las mismas mediciones del
apéndice AIAG y se renumeran las piezas 1 a 30 —de modo que ninguna la midan dos
operadores— el layout es un anidado 3 × 10 × 3 y se cumple

```
SC_Operador(anidado)      = SC_Operador(cruzado)        = 3.1673
SC_Pieza(Operador)        = SC_Pieza + SC_Interacción   = 88.3619 + 0.3590
SC_Repetibilidad(anidado) = SC_Repetibilidad(cruzado)   = 2.7589
gl_Pieza(Operador) = o(n−1) = 27 = 9 + 18
```

(el término cruzado se anula porque, para una pieza fija, los residuos de
interacción suman cero sobre los operadores). Las cuatro cantidades de la
derecha son las publicadas por Minitab, así que el anidado queda anclado en los
mismos números. Se suma un caso construido a mano con los tres cuadrados medios
exactos, y pruebas de propiedad. El dataset está en
`datasets/aiag-msa4-anidado.json`.

## Motor de atributos

Falta un dataset de atributos con resultados publicados (el candidato es el
ejemplo del manual AIAG MSA 4.ª ed.), y está anotado como deuda. Mientras tanto
el motor **no** se valida contra números inventados, sino contra tres cosas que
no dependen de conseguir ese archivo:

- **Casos resueltos a mano** —cuatro piezas, dos evaluadores, dos réplicas— con
  la cuenta escrita junto a la prueba.
- **Identidades exactas de kappa**: un caso de Fleiss que da 7/15, y dos de
  Cohen que dan 0.75 y 0.40, con las tablas construidas para que el valor salga
  fracción exacta.
- **Propiedades**: renombrar las categorías no cambia nada, el orden de las
  filas tampoco, el acuerdo perfecto da 100 % y kappa 1, kappa cae a cero cuando
  el acuerdo lo explica el desbalance del lote, y el intervalo de
  Clopper-Pearson se comprueba **contra la propia binomial**, sin tablas de por
  medio.

El ejemplo que carga el botón es un caso **construido a mano** para enseñar a
leer las cifras —cada evaluador falla de una manera distinta a propósito—, no un
dataset de validación, y lo dice al cargarlo.

### La categoría de rechazo se elige, no se adivina

Con dos categorías y
estándar, hay que decir cuál significa *pieza no conforme*: de esa elección
depende cuál error es una **fuga** (dejar pasar una mala, le llega al cliente,
umbral 2 %) y cuál una **falsa alarma** (rechazar una buena, se queda en la
planta, umbral 5 %). Mientras no se elija, la efectividad y los dos errores no
se calculan y la página dice por qué; el acuerdo y kappa no dependen de esa
elección y se publican igual. Antes se tomaba por defecto la segunda categoría
en orden de aparición, así que los mismos datos capturados en otro orden de
filas intercambiaban los dos errores.

## Diseño e identidad de la pieza

`assets/js/design.js` decide, **sin DOM**, dos cosas que antes vivían pegadas a
la pantalla: qué identidad tiene una pieza en cada método (en el anidado, el par
`operador|pieza`) y a qué método pertenece un archivo que se importa. Ningún
cambio de método se deduce ya de cómo se llamen las piezas: manda el que el
archivo **declara**, y lo que solo se sospecha se pregunta. `tests/tests-design.js`
cubre los seis escenarios de la auditoría —numeración local y global, cruzado
compartido, importación que conserva el método, reordenar filas y renombrar
piezas— y `tests/prueba-diseno.js` comprueba en un navegador de verdad que la
aplicación cablea ese modelo.

## Revisión de residuos (fase 1)

Los dos motores de variables publican `result.residuals`: una entrada por
medición con su valor ajustado y su residuo, los grados de libertad del error
y el modelo usado.

- **Con interacción** (o en el anidado), el ajustado es el promedio de la celda
  operador × pieza (o del lote).
- **Con la interacción agrupada**, el modelo es aditivo: media del operador +
  media de la pieza − media global.

`assets/js/normalidad.js` arma con eso la gráfica Q-Q, la de residuos contra
ajustados y los avisos de mediciones atípicas (más de 3 desviaciones del
ajustado). **No publica veredicto de normalidad**: los residuos de una celda
suman cero, así que no son independientes, y con 2 réplicas salen en pares
−d, +d. Un valor p sobre ellos no significaría lo que promete.

### Contra qué se valida

- La suma de cuadrados de los residuos del AIAG es el término de error del
  modelo agrupado: 0.3590 + 2.7589 = 3.1179 con 78 gl.
- El cuantil normal, el estadístico A² de Anderson-Darling, el sesgo y la
  curtosis coinciden con SciPy 1.18 a 1e-7 o mejor; el valor p de
  Anderson-Darling, con las fórmulas de D'Agostino y Stephens evaluadas aparte.
- Propiedades: ajustado + residuo = medición; con 2 réplicas, pares −d, +d;
  Anderson-Darling no cambia con un cambio de unidades.

## Motor de capacidad (fase 2)

Para mediciones del proceso **en orden de tiempo**: subgrupos del mismo tamaño
(2 a 25) o individuales (tamaño 1). La pantalla reusa la rejilla de captura con
un solo operador oculto: cada renglón es un subgrupo y cada columna una
medición.

- **σ dentro**: con subgrupos se elige el método. Por omisión, R-barra / d2 con
  carta X-barra y R, como el manual AIAG de SPC; o s-barra / c4 con carta
  X-barra y s, como JASP. Con individuales, MR-barra / 1.128. **σ total**:
  desviación estándar de todas las mediciones.
- **Captura en una columna** (formato por omisión, como JASP): se indica el
  número total de mediciones y el tamaño de subgrupo (desplegable), y la tabla
  sale en una sola columna con el subgrupo de cada medición a un lado. La
  configuración dice cuántos subgrupos salen y cuántas mediciones sobran (las
  que no completan el último subgrupo no entran). Pegar en la primera celda una
  columna de otro largo ajusta la tabla. Con **Tabla por subgrupos** cada
  renglón es un subgrupo. Importar acepta también un CSV con solo la columna
  medición.
- **Estabilidad**: prueba 1 (un punto fuera de los límites) en las dos cartas
  y prueba 2 (9 puntos seguidos del mismo lado de la línea central) en la de
  posición, como las pruebas 1 y 2 de Minitab.
- **Índices**: Cp, Cpk con σ dentro; Pp, Ppk con σ total; con un solo límite,
  solo el lado que existe.
- **Intervalos de confianza** (90 % por omisión, como JASP; también 95 y 99 %),
  con las fórmulas de JASP: Cp y Pp con la chi-cuadrada; Cpk y Ppk con la
  aproximación de Bissell, √(1/(9N) + índice²/(2 gl)). Grados de libertad:
  N − 1 para el largo plazo; para el corto plazo, 0.9 · k(n − 1) con R-barra,
  f(n) · k(n − 1) con s-barra (f = 0.95 con n = 5, tabla de Bissell) y
  0.9 · (N − 1) con individuales: los N − 1 rangos móviles cuentan como
  subgrupos de 2 con la regla de R-barra. Verificado contra el reporte de JASP
  del estudio 012CP200AA (76 individuales, LSL 5.5): Cpk 2.444, IC al 90 %
  de 2.092 a 2.796.
- **Valor objetivo y Cpm** (opcional): Cpm mide la dispersión alrededor del
  objetivo, √(Σ(x − T)²/N), en lugar de la media. Si el objetivo no es el
  centro de la especificación se usa el lado más corto. Intervalo con la
  chi-cuadrada y gl = N(1 + a²)²/(1 + 2a²), a = (media − T)/σ total.
- **Límite físico** (JASP «Boundary»): un LSL o USL marcado como físico (la
  medición no puede pasar de ahí, como el 0 de una planitud) no es
  especificación: ese lado no tiene índice ni PPM, y Cp, Pp y sus intervalos no
  se calculan. Con los dos marcados no hay índices ni Cpm.
- **Gráfica de probabilidad**: los puntos contra la recta normal (media y σ
  total) con una banda al 95 %: percentil ± 1.96 · σ · √(1/N + z²/(2N)), la
  de JASP con las varianzas de máxima verosimilitud de la normal.
- **PPM**: observadas (contadas) y esperadas (de la normal) por separado.
- **Clasificación** (1.33 o más aceptable, 1.00 a menos de 1.33 condicional, menos de
  1.00 no aceptable) **solo si el proceso es estable y los datos no rechazan la
  normalidad**. Si no, los índices se publican sin clasificar y el aviso dice
  por qué. Sin LSL ni USL no hay índices: salen la carta y la distribución.

### Contra qué se valida

**Contra JASP**: el ejemplo de 15 datos en subgrupos de 5 (LSL 0, USL 10) da
con la carta X-barra y s las mismas cifras que publica JASP: σ dentro 1.449,
Cpk 0.905, Ppk 0.945, PPM esperadas, límites de las dos cartas y
Anderson-Darling. Con R-barra / d2, σ dentro sale 1.433: la diferencia es del
método, no un error.

Los intervalos al 90 % de Pp (0.823 a 1.563) y Ppk (0.619 a 1.271) coinciden con
JASP 0.19. Los de Cp y Cpk no, y es a propósito: JASP 0.19 calculaba los grados
de libertad del corto plazo con k y n invertidos (0.9 · 5 · (3 − 1) = 9, y daba
Cp 0.699 a 1.577, Cpk 0.526 a 1.283). JASP lo corrigió el 12-nov-2026 (commit
af2f957 de jaspQualityControl) a f(n) · k(n − 1) = 0.95 · 12 = 11.4, que es lo
que usa esta página: Cp 0.749 a 1.531, Cpk 0.562 a 1.247. Los valores y el Cpm
(0.973, intervalo 0.698 a 1.237 con objetivo 5) se recalcularon con SciPy.

Además, una implementación independiente en Python (NumPy y SciPy 1.18) con las mismas
fórmulas, sobre dos conjuntos: 25 subgrupos de 5 (con una señal real en el
subgrupo 16) y 30 individuales. Coinciden σ dentro, σ total, Cp, Cpk, Pp, Ppk,
PPM esperadas, A² y los límites de la carta. Más propiedades: cambiar de
unidades no mueve los índices; reordenar los subgrupos no cambia Cp ni Pp pero
sí la carta; con individuales, el rango móvil sí depende del orden.

El ejemplo que carga el botón (25 subgrupos de 5, especificación 10.00 ± 0.06)
está generado para ver el método funcionando, no es un dataset publicado, y lo
dice al cargarlo.

## Identificación de distribución (fase 3)

Equivale a *Individual Distribution Identification* de Minitab. Se usa en dos
lugares: como método propio del menú (grupo Proceso), para revisar una columna
de datos sin especificación, y dentro de Capacidad cuando Anderson-Darling
rechaza la normal.

- **Candidatas:** normal, lognormal, Weibull, gamma, exponencial, logística y
  Box-Cox (y = x^λ, λ en [−5, 5]) más normal. Las cinco que solo existen para
  valores positivos no se ajustan si hay ceros o negativos, y se dice.
- **Parámetros:** máxima verosimilitud. En la normal y la lognormal la
  desviación estándar es la insesgada, como Minitab.
- **Anderson-Darling:** estadístico A² con el modelo ajustado. Valor p: fórmula
  de D'Agostino y Stephens en normal, lognormal y Box-Cox; en Weibull, gamma,
  exponencial y logística, por simulación (1000 muestras del modelo ajustado,
  reajustando cada una), como `scipy.stats.goodness_of_fit`. La semilla sale de
  los datos: el mismo archivo da siempre el mismo p.
- **AIC:** 2k − 2 lnL, con lnL de máxima verosimilitud. Box-Cox incluye el
  jacobiano, así que su AIC se compara con las demás en la escala original.
- **Mejor ajuste:** AIC más bajo entre las candidatas con p ≥ 0.05. Si ninguna
  pasa, no hay mejor ajuste. El AIC compara candidatas entre sí; no prueba que
  el modelo describa bien las colas.
- **Ppk por percentiles (Capacidad):** con el modelo de mejor ajuste,
  Ppk = min[(USL − X50) / (X99.865 − X50), (X50 − LSL) / (X50 − X0.135)] y
  Pp = (USL − LSL) / (X99.865 − X0.135); PPM esperadas, de las colas del
  modelo. Se clasifica con el mismo criterio de 1.33 y 1.00 solo si el proceso
  es estable. Sin modelo defendible no se publica.
- **Validación:** parámetros, A², lnL y λ de Box-Cox contra SciPy 1.18; p por
  simulación contra `goodness_of_fit` a ±0.035; Ppk por percentiles contra
  `gamma.ppf` (tests/tests-distribuciones.js).
- **Pendiente:** la transformación de Johnson no está implementada.

