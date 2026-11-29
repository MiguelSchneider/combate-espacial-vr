// ---------------------------------------------------------------------------
// config.js — Constantes de equilibrio del juego.
// Todas las distancias en metros, tiempos en segundos y ángulos en radianes.
// Ajusta aquí la dificultad sin tocar la lógica.
// ---------------------------------------------------------------------------

export const CFG = {
  jugador: {
    inicio: [0, 60, 1400], // posición inicial (el crucero está en el origen)
    rapidezCrucero: 70, // velocidad base con el stick en reposo
    rapidezMin: 25,
    rapidezMax: 140,
    respuestaRapidez: 1.2, // cuanto mayor, antes alcanza la velocidad pedida
    maxCabeceo: 1.1, // velocidades angulares máximas (rad/s)
    maxAlabeo: 1.9,
    maxGuinada: 0.6,
    suavizado: 4.0, // amortiguación de los giros (mayor = más seco)
    escudoMax: 100,
    cascoMax: 100,
    regenEscudo: 7, // puntos de escudo por segundo
    retardoRegen: 4, // segundos sin daño antes de regenerar
    radio: 3.2, // esfera de colisión de la nave
  },

  laser: {
    max: 256, // tamaño del pool compartido por todos los bandos
    rapidezJugador: 650,
    danoJugador: 10,
    cadencia: 0.11, // segundos entre pares de disparos
    vida: 2.2,
    convergencia: 350, // distancia a la que convergen los 4 cañones
  },

  caza: {
    max: 12,
    vida: 30,
    radio: 5,
    rapidezMin: 78,
    rapidezMax: 98,
    giro: 1.25, // rad/s: limita la brusquedad de las maniobras
    distAtaque: 650,
    distRuptura: 110, // si se acerca más, rompe el ataque y evade
    conoDisparo: 0.14,
    laserRapidez: 300,
    dano: 5,
  },

  torreta: {
    vida: 60,
    radio: 9,
    alcance: 950,
    giro: 0.7,
    cadencia: 1.7,
    rapidezBala: 170, // lenta a propósito: se ve venir y se puede esquivar
    dano: 14,
    anticipo: 0.8, // 0 = apunta donde estás, 1 = predicción perfecta
    factorSinEscudo: 0.7, // multiplicador de la cadencia cuando cae la barrera (<1 = más rápido)
  },

  generador: { vida: 160, radio: 17 },
  puente: { vida: 450, radio: 30 },

  // Control con los mandos Touch (ver src/input.js).
  control: {
    modo: 'palanca', // esquema inicial: 'palanca' (el mando es la palanca) o 'sticks'
    mano: 'right', // mano de la palanca; si solo hay un mando conectado, se usa ese
    anguloMax: 0.5, // rad (~29°) de inclinación para el mando a fondo
    zonaMuerta: 0.06, // rad (~3,5°) alrededor del centro en los que no pasa nada
    curva: 1.35, // >1 = más precisión cerca del centro
    guinadaPorGiro: true, // girar la muñeca controla la guiñada
    timonStick: 0.8, // fuerza del timón con el stick (izquierda/derecha)
    rapidezGases: 0.9, // recorrido de la palanca de gases por segundo con el stick a fondo
  },

  // Calidad gráfica. Los valores por defecto están pensados para Quest 3;
  // en Quest 2, si el framerate cae, baja primero `relieve` y `texturaCasco`.
  graficos: {
    texturaCasco: 1024, // lado de la textura de blindaje (256 / 512 / 1024)
    relieve: true, // normal map en el blindaje (lo más caro por píxel)
    reflejos: true, // reflejos de entorno en los metales
    cielo: 2048, // ancho de la textura del cielo (1024 / 2048 / 4096)
    planeta: 1024, // ancho de la textura del planeta
    anisotropia: 4, // nitidez de las texturas vistas en ángulo rasante
    greebles: 1.4, // densidad de detalle sobre el casco del crucero (0 = liso)
    focos: true, // focos que iluminan la panza del destructor
    focosPotencia: 0.8, // intensidad de esos focos
    exposicion: 1.15, // brillo general tras el mapeo de tonos
  },

  audio: {
    volumen: 0.6, // volumen maestro
    hrtf: true, // false = panorama estéreo simple (menos CPU, menos precisión)
    voces: 10, // efectos posicionales simultáneos
    motoresCaza: 4, // cazas cercanos cuyo motor se oye a la vez
  },

  oleadas: {
    inicial: 3, // cazas de la primera oleada
    incremento: 1, // cazas extra por oleada
    maxPorOleada: 6,
    pausa: 7, // segundos entre que cae el último caza y sale la siguiente
    pausaMin: 3.5, // la pausa se acorta con cada oleada hasta este mínimo
    intervaloDespegue: 0.7, // segundos entre un caza y el siguiente al salir del hangar
    refuerzo: 2, // cazas extra que salen al perder cada generador
    maxVivos: 9, // tope de cazas simultáneos (el pool admite CFG.caza.max)
  },
};
