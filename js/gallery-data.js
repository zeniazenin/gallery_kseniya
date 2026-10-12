// ---------------------------------------------------------------------------
// Gallery content. Edit freely.
//
// Each work has a painting image and a generated room. The room block tells the
// 3D engine how to rebuild the room from its flat picture:
//   vp   : [x, y]           vanishing point, as a fraction of the image (0..1, y from top)
//   wall : [l, t, r, b]     the back wall's rectangle in the image, same units
// Everything else (depth, floor and ceiling height, side walls) is derived.
// ---------------------------------------------------------------------------

export const ARTIST = {
  name: 'Kseniya Galper',
  short: 'GALPER',
  location: 'Boston',
  instagram: 'https://www.instagram.com/kseniyagalper/',
  statement: [
    'Kseniya Galper is a Boston-based painter working mainly in oil on wood. She calls herself a slow painter: a portrait is measured, built up and revised, set aside and returned to.',
    'Her subject is the geometry of the human figure — how light breaks a face and a body into planes — and the small facts of expression and posture that give a sitter away. Many of her figures look straight back at you.',
  ],
};

export const WORKS = [
  {
    id: 1,
    title: 'Blue Kimono',
    display: { type: 'wall', scale: 0.95 },
    medium: 'Oil on wood',
    image: 'Paintings/Galper1.jpg',
    room: { image: 'rooms/room1.jpg', vp: [0.5, 0.49], wall: [0.33, 0.07, 0.67, 0.62] },
    note: 'A figure folded in on herself against a scuffed studio wall; the kimono is the only saturated thing in the room.',
  },
  {
    id: 2,
    title: 'The Veil',
    display: { type: 'suspended', depth: 0.58, scale: 0.86 },
    medium: 'Oil on wood',
    image: 'Paintings/Galper2.jpg',
    room: { image: 'rooms/room2.jpg', vp: [0.5, 0.56], wall: [0.325, 0.07, 0.69, 0.68] },
    note: 'Cool whites folded over a face lit from one side, against a near-black teal ground.',
  },
  {
    id: 3,
    title: 'Red Dress',
    display: { type: 'wall', scale: 0.92 },
    medium: 'Oil on wood',
    image: 'Paintings/Galper3.jpg',
    room: { image: 'rooms/room3.jpg', vp: [0.5, 0.58], wall: [0.33, 0.09, 0.67, 0.72] },
    note: 'Panelled walls, a Persian rug and a sitter who is all red — the painting that gave this room its furniture.',
  },
  {
    id: 4,
    title: 'Evening, Across the Water',
    display: { type: 'suspended', depth: 0.68, scale: 0.92 },
    medium: 'Oil on wood',
    image: 'Paintings/Galper4.jpg',
    room: { image: 'rooms/room4.jpg', vp: [0.5, 0.58], wall: [0.33, 0.14, 0.67, 0.72] },
    note: 'A lilac dusk and a city skyline behind a girl who is not interested in either.',
  },
  {
    id: 5,
    title: 'Signal',
    display: { type: 'wall', scale: 0.9 },
    medium: 'Oil on wood',
    image: 'Paintings/Galper5.jpg',
    room: { image: 'rooms/room5.jpg', vp: [0.5, 0.57], wall: [0.33, 0.25, 0.68, 0.72] },
    note: 'Golden hour over a green marsh; the phone screen is the one dark plane in the picture.',
  },
  {
    id: 6,
    title: 'Headwind',
    display: { type: 'suspended', depth: 0.5, scale: 0.86 },
    medium: 'Oil on wood',
    image: 'Paintings/Galper6.jpg',
    room: { image: 'rooms/room6.jpg', vp: [0.5, 0.58], wall: [0.32, 0.18, 0.68, 0.72] },
    note: 'Wind, water and a sky cut into blue facets.',
  },
  {
    id: 7,
    title: 'Green Sofa',
    display: { type: 'wall', scale: 0.88 },
    medium: 'Oil on wood',
    image: 'Paintings/Galper7.jpg',
    room: { image: 'rooms/room7.jpg', vp: [0.48, 0.6], wall: [0.3, 0.14, 0.66, 0.8] },
    note: 'Warm plaster, olive green and a white sheet — the quietest room in the gallery.',
  },
  {
    id: 8,
    title: 'Yellow',
    display: { type: 'suspended', depth: 0.72, scale: 0.9 },
    medium: 'Oil on wood',
    image: 'Paintings/Galper8.jpg',
    room: { image: 'rooms/room8.jpg', vp: [0.5, 0.55], wall: [0.33, 0.19, 0.68, 0.8] },
    note: 'Saffron against viridian under a square of sky.',
  },
];
