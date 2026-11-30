# Combate Espacial VR (Three.js + WebXR · Meta Quest)

Juego de combate espacial en primera persona para Meta Quest Browser. JavaScript puro
(ES Modules), Three.js y WebXR nativo. Sin assets externos: toda la geometría y el
sonido son procedurales.

**Jugar ahora:** https://miguelschneider.github.io/combate-espacial-vr/ (ábrelo en
Meta Quest Browser y pulsa *ENTER VR*; en un ordenador se juega con el teclado).

## Ejecutar

```bash
npm install
npm run dev
```

`npm run dev` sirve por **HTTPS** (certificado autofirmado) en toda la red local.
Vite muestra una URL `Network: https://192.168.x.x:5173/`.

### En el Quest

1. Conecta el visor a la **misma Wi-Fi** que el ordenador.
2. Abre esa URL `https://<IP>:5173` en Meta Quest Browser.
3. Acepta el aviso de certificado (*Avanzado → Continuar*). Solo la primera vez.
4. Pulsa **ENTER VR**.

Alternativa por cable, sin certificado (`localhost` ya es contexto seguro):

```bash
adb reverse tcp:5173 tcp:5173
```

y abre `https://localhost:5173` en el visor.

### En escritorio (pruebas rápidas)

```bash
npm run dev:http
```

Abre `http://localhost:5184` y juega con el teclado.

## Publicar en GitHub Pages

```bash
npm run deploy
```

Compila y sube `dist/` a la rama `gh-pages`, que es la que sirve GitHub Pages. La
página tarda uno o dos minutos en actualizarse.

## Controles

Hay dos esquemas; se cambia en el menú con **A** o **X** (tecla `M`) y se recuerda.

### Palanca (por defecto): el mando es la palanca de un avión

Se juega con **una sola mano** (la derecha, o el único mando conectado).

| Acción | Mando |
| --- | --- |
| Cabeceo | Inclinar el mando adelante (morro abajo) o atrás (morro arriba) |
| Alabeo | Inclinar el mando a izquierda o derecha |
| Guiñada | Girar la muñeca, o stick a izquierda/derecha (timón) |
| Gases | Stick arriba/abajo: la potencia **se queda** donde la dejas |
| Disparar / iniciar / reiniciar | Gatillo |
| Soltar la palanca | Mantener el agarre: recoloca la mano; al soltar, esa postura es el centro |
| Aerofreno (giros cerrados) | Mantener A / X |
| Postcombustión | Mantener B / Y |
| Recentrar vista y palanca | Clic del stick |

La postura de la mano al apretar el gatillo para empezar es el centro de la palanca.
Sensibilidad, zona muerta y mano se ajustan en el bloque `control` de `src/config.js`.

### Sticks (clásico)

| Acción | Mando |
| --- | --- |
| Cabeceo / alabeo | Stick derecho |
| Guiñada / acelerador | Stick izquierdo |
| Disparar | Gatillos o agarres |
| Recentrar | Clic del stick |

### Teclado (escritorio)

`↑` `↓` cabeceo · `A` `D` alabeo · `Q` `E` o `←` `→` guiñada · `W` `S` acelerador ·
`Espacio` disparo · `R` recentrar · `M` cambiar esquema · `H` hipersalto (atajo).

## HUD

- **Anillo alrededor de la mira**, en cuatro arcos: velocidad (izquierda), palanca de gases en
  órbita o altura sobre el suelo en el planeta (derecha), escudo (arriba) y casco (abajo; pasa
  a ámbar y a rojo parpadeante según baja).
- **Pantallas vivas de la cabina** (`pantallas.js`): osciloscopio, relojes de motor, horizonte
  artificial con el alabeo y cabeceo reales, barrido de sensores, matrices de datos y testigos.
  Son una sola malla con un único shader, sin texturas que actualizar.
- **Carteles**: los avisos salen arriba, en cola (ninguno pisa al anterior); las indicaciones
  continuas («mantén el gatillo», carga del hiperimpulsor con su barra) van bajo la mira, y el
  panel de mensajes en el centro. Todo texto se ajusta a su caja.
- **Minimapa** (solo en el planeta, a la izquierda del salpicadero): se va descubriendo según
  sobrevuelas el terreno, gira con tu rumbo y una flecha magenta en el borde señala siempre el
  castillo, con su distancia. Puntos naranjas: torretas; rojos: cazas.

## Objetivo

La misión tiene dos fases y solo hay victoria al completar la segunda.

**Fase 1 — El destructor**

1. Destruye los **2 generadores de escudo** (cúpulas azules: una arriba, otra bajo el casco).
2. Con los escudos caídos, destruye el **puente de mando** (torre superior).
3. Las **torretas** (proyectiles rojos lentos) y los **cazas** (ráfagas verdes) son opcionales
   pero peligrosos. Tus escudos se regeneran tras unos segundos sin recibir daño.

**Fase 2 — Liberar el planeta**

Cuando el destructor se parte, un cartel da la nueva orden y la partida continúa: apunta al
planeta y salta (ver más abajo). Sales del hipersalto con el morro hacia **el castillo**,
a algo más de un kilómetro; la flecha del blanco te guía hasta él.

- **El castillo** es una fortaleza de cubos de más de 400 m de lado, con dos recintos:
  - foso con puente y obeliscos de fuego, y una **muralla exterior** con bastiones de tejado
    rojo, catapultas y puerta con rastrillo;
  - la **liza**: avenida de estandartes, campamento de tiendas con hogueras, huertos y arboleda;
  - la **muralla interior**, más alta, con las torres artilladas, pendones y adarves con braseros;
  - el **patio de armas**: casas, pozo, puestos de mercado y la escalinata;
  - la **torre del homenaje**, de piedra clara y escalonada, con cuatro torreones de tejado
    azul, vidriera, ventanas encendidas y una corona de pináculos dorados.

  Forma parte del terreno: es sólido y se puede derribar a cañonazos, muro a muro; los
  tejados, tiendas y estandartes también caen si les disparas.
- **9 torretas** lo defienden desde lo alto de las torres (más duras que las del resto del
  mundo). Mientras quede una en pie, el **núcleo** está cubierto por un escudo.
- **El núcleo** es el cristal que corona la aguja central de la torre del homenaje. Con el escudo
  caído, destrúyelo: aparece *¡PLANETA LIBERADO!* y termina la misión.

El panel muestra las torretas del castillo que quedan y si el núcleo está *BLINDADO* o
*EXPUESTO*. Por todo el planeta siguen las torretas sueltas y los cazas perseguidores. Si
visitas el planeta durante la fase 1 el castillo ya está allí, pero su núcleo no se puede
dañar hasta que caiga el destructor. Si te derriban en cualquier fase, la misión empieza de
nuevo; si vuelves a órbita y saltas otra vez, el mundo (y el castillo) son nuevos.

## Hipersalto al planeta

En pleno combate puedes abandonar la órbita y bajar a la superficie del planeta anillado:

1. **Apunta el morro al planeta** (sin ningún enemigo en el centro de la mira). El HUD
   avisa: *PLANETA EN RUMBO*.
2. **Mantén el gatillo** ~1,3 s: el hiperimpulsor se carga (0–100 %) y salta. Soltar el
   gatillo o desviarte cancela la carga.
3. Tras el túnel de estelas apareces sobre un **mundo de cubos generado al azar**: distinto
   en cada visita (relieve, lagos, biomas y hasta el color del cielo y de los bosques).

En la superficie:

- **Terreno infinito** de cubos de 8 m: prados con flores y matas, bosques de robles,
  abedules, pinos y setas gigantes, sabana, desiertos con cactus, playas con palmeras,
  tundra con lagos helados, ríos, lagos con nenúfares y cordilleras nevadas con vetas de
  mineral en la roca. Se genera por trozos alrededor de la nave y se recicla lo que queda atrás.
- **Aldeas**: grupos de casas (tejado a dos aguas, puerta, ventanas, chimenea) con su huerto.
- **Aspecto de bloques**: cada cubo lleva una textura de 16 × 16 píxeles sin filtrar, borde
  de hierba en lo alto de las paredes y sombreado en las esquinas.
- **Todo se rompe**: cada disparo que toca el suelo arranca cubos (salen cascotes y queda la
  tierra quemada), y los árboles, cactus y casas desaparecen al alcanzarlos. Insistiendo en
  un punto se abre un cráter. Las torretas, al estallar, dejan el suyo.
- **Torretas de tierra** (fortines de piedra con cañón doble) repartidas por el mundo: te
  disparan los mismos proyectiles rojos lentos que las del crucero. Aparecen en el radar y
  se destruyen con los láseres; el panel cuenta las derribadas.
- **Cazas perseguidores**: a los pocos segundos entra una pareja tras de ti y después
  llegan más, de uno en uno. Esquivan el terreno.
- **El suelo hace daño**: si lo tocas, la nave rebota y pierde escudo o casco. El panel
  muestra tu altura sobre el terreno (en rojo por debajo de 60 m).
- En el cielo se ven el sol y **el anillo del planeta**, cruzando de lado a lado.

Para **volver a órbita**: sube, apunta el morro al cielo (unos 40° o más) y mantén el
gatillo. El crucero te espera tal como lo dejaste.

Ajustes en `CFG.planeta` y `CFG.salto` (`src/config.js`): `radioChunks` (distancia de
dibujado: 3 = más ligero, 5 = más lejos), `arboles` (densidad de vegetación), `nubes`,
`aldeas` (frecuencia), `castillo` (distancia y dureza), dureza de las torretas y ritmo
de los perseguidores.

## Daños visibles en el destructor

Cada disparo que alcanza el crucero **arranca blindaje**: se abre un boquete de bordes
cúbicos por el que se ve el interior quemado, rodeado de chapa chamuscada y brasas, y sale
metralla. Si insistes en el mismo punto, el boquete crece (hasta ~12 m en el casco). Pasa
igual en las torretas, los generadores de escudo y el puente (este último solo cuando ha
caído la barrera, que mientras tanto absorbe los disparos). Los daños se quedan hasta que
reinicias la misión, también en los restos a la deriva.

Técnicamente no se modifica la geometría: cada pieza guarda una lista de hasta 24 esferas
en sus coordenadas locales y el shader del blindaje descarta los píxeles que caen dentro
(`conDanos` en `src/materiales.js`).

## Estructura

```
src/
├── main.js      Renderer WebXR, máquina de estados y bucle principal
├── config.js    Constantes de equilibrio (velocidades, vida, cadencias)
├── input.js     Mandos XR (palanca por inclinación o sticks), teclado, hápticos
├── player.js    Nave: cabina procedural, modelo de vuelo, escudo/casco
├── weapons.js   Pool instanciado de láseres y colisiones
├── enemies.js   Crucero (módulos, torretas, oleadas) y cazas con IA
├── effects.js   Cielo, sol, planeta, luces, partículas y resplandores
├── planeta.js   Superficie: terreno de cubos por trozos, cielo, nubes y torretas
├── salto.js     Efecto del hipersalto (estelas y fogonazo)
├── hud.js       Mira, radar 3D, barras, blanco, avisos y paneles de inicio/fin
├── audio.js     Audio espacial sintetizado (Web Audio + PositionalAudio)
├── texturas.js  Texturas procedurales: blindaje, cielo, planeta, consolas
├── materiales.js  Material PBR de blindaje compartido
└── geom.js      Fusión de geometría, color por vértice y UV en metros
```

## Gráficos

Todo sigue siendo procedural (ni una imagen ni un modelo externo), pero ahora con
materiales físicos:

- **Blindaje PBR**: una textura teselable de paneles, juntas, rejillas y remaches, con
  mapa de relieve y de rugosidad/metal generados al arrancar. La comparten crucero,
  cazas y tu nave.
- **Reflejos de entorno**: los metales reflejan el cielo, el sol y el planeta.
- **Mapeo de tonos ACES**, que comprime las altas luces como una cámara.
- **Cielo** con Vía Láctea, polvo y nebulosas; **sol** con halo.
- **Planeta con anillos**: océanos, nubes, casquetes y atmósfera, y un sistema de anillos
  con miles de bandas y huecos. El planeta proyecta su sombra sobre los anillos y los
  anillos sobre el planeta (calculado en el shader, sin coste apreciable).
- **Destructor** con proa en cuña, chaflanes y contrafuertes, superestructura en
  terrazas, hangares laterales iluminados (de ahí despegan los cazas), barquillas,
  quillas, radiadores, mástiles, baterías antiaéreas, dos capas de detalle fino sobre
  todo el casco, toberas principales y auxiliares, y balizas de navegación. Además:
  estelas de plasma animadas en los siete motores, campos de contención en los hangares,
  artillería pesada, depósitos ventrales, alerones y derivas de popa, luces de recorrido
  por las aristas y un radar giratorio.
- **Cabina**: instrumentos montados como monitores, pantallas auxiliares y botoneras
  luminosas (consolas, pedestal y techo), tiras de LED, cableado, pedales, asiento,
  góndolas de motor y luces de posición en las alas.
- **Resplandores**: láseres, toberas, generadores y explosiones llevan halo luminoso
  (sustituye a un bloom de posproceso, que en WebXR sería demasiado caro).

Lo que **no** hay, porque no cabe en un visor autónomo a 72–90 FPS: sombras en tiempo
real, iluminación global y posprocesado.

### Ajustes de calidad

En `src/config.js`, bloque `graficos`. Si el framerate cae (sobre todo en Quest 2),
baja en este orden: `relieve: false`, `texturaCasco: 256`, `greebles: 0.5`,
`reflejos: false`.

## Rendimiento

- ~40 draw calls y ~100.000 triángulos en combate.
- En la superficie del planeta: ~55 draw calls y entre 90.000 y 170.000 triángulos según
  el paisaje (medido en escritorio). Cada trozo de terreno es una sola malla con la luz
  horneada en el color por vértice, sin luces en el shader. Si en el visor va justo, baja
  `CFG.planeta.radioChunks` a 3.
- Todo lo repetido va instanciado o en pools fijos (256 láseres, 900 partículas,
  12 cazas, 64 fragmentos): no se reserva memoria durante la partida.
- Las texturas se generan al cargar: ~1 s en un ordenador de sobremesa, y bastante más
  en el visor (pantalla en negro mientras tanto).

## HUD de cabina

- **Radar esférico** (derecha del salpicadero): tu nave es el punto blanco central y la
  línea marca la proa. Rojo = cazas, naranja = torretas, azul = generadores, amarillo =
  puente. El tallo de cada punto indica si está por encima o por debajo de ti. Alcance
  1.500 m con escala no lineal (lo cercano se ve más separado).
- **Barras 3D** (izquierda): escudo y casco; el casco parpadea en rojo por debajo del 35 %.
- **Blanco**: la mira fija el contacto más centrado; si no apuntas a nada, se marca el
  siguiente objetivo de misión. Corchetes sobre el blanco, o una flecha junto a la mira
  indicando hacia dónde virar si queda fuera de la vista.

## Audio espacial

Todo el sonido se sintetiza con Web Audio (sin archivos) y se ubica con
`THREE.PositionalAudio`; el oyente va en la cámara, así que girar la cabeza cambia lo
que oyes. **Usa auriculares** para apreciarlo.

- Motores de los cazas cercanos con efecto Doppler: se les oye venir y pasar.
- Explosiones, disparos de cazas y torretas e impactos en el casco, cada uno en su sitio.
- Zumbido grave del crucero, que crece al acercarte.
- Tus propios láseres, alertas y motor suenan dentro de la cabina, sin espacializar.

Si el visor va justo de CPU, pon `audio.hrtf: false` en `src/config.js`.

## El crucero

- **Barrera**: burbuja de energía (shader propio) alrededor del puente. Absorbe todos los
  disparos y cada impacto dibuja una onda en el punto tocado. Con un solo generador
  pierde intensidad y parpadea; al caer el segundo, estalla hacia fuera y se apaga.
- **Refuerzos**: cada generador destruido hace despegar cazas extra. Los cazas salen del
  costado del crucero de uno en uno, y las oleadas llegan cada vez más seguidas.
- **Sin barrera**, las torretas disparan más rápido.
- **Destrucción**: al caer el puente hay 6 s de explosiones en cadena con las luces
  fallando; después el casco se parte en dos mitades que quedan a la deriva (ya sin
  colisión) con explosiones secundarias.
