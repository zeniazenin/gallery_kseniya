# Room prompts

The eight room interiors were generated with Google's Nano Banana (Gemini image
model), 16:9. Each prompt starts with the same geometry preamble so the engine
can rebuild the room in 3D, followed by a style block matched to the painting's
palette.

To regenerate a room: paste the full prompt into Gemini, save the result as
`rooms/roomN.jpg` (any size, 16:9), then check `vp`/`wall` for that room in
`js/gallery-data.js` — those are the vanishing point and the back-wall
rectangle as fractions of the image (y measured from the top). If the new
picture's back wall sits somewhere else, adjust those four numbers.

## Preamble (identical for every room)

> Photorealistic architectural interior rendering of a completely empty room,
> strict symmetrical one-point perspective: camera at eye level in the exact
> center of the room, facing the back wall straight on; the back wall is a flat
> rectangle filling the central third of the frame; floor, ceiling, left wall
> and right wall recede evenly toward the center vanishing point. Nothing on
> the back wall at all: no artwork, no window, no door.

…followed by one of the style blocks below, and ending with:

> No people, no text, [no furniture | nothing in the middle of the room], 16:9 landscape.

## Room 1 — Blue Kimono (Galper1)

A bright painter's loft: walls of rough aged white-grey lime plaster with faint patches of pale sage and warm grey, scuffed and layered like an old studio wall; a thin horizontal band of faded brick-red paint high along the top of the walls near the ceiling; smooth pale grey concrete floor with soft reflections; soft diffused daylight from unseen tall windows on the left, cool and even. A single simple low wooden bench against the left wall. Colour palette: chalk white, cool grey, pale sage, raw sienna wood, one accent of faded red. Painterly but realistic, loose brushy texture in the plaster.

## Room 2 — The Veil (Galper2)

A dark, hushed, chapel-like room: walls of deep teal-blue and prussian-blue plaster with loose brushy darker patches and a few chalky white scuffs, floor of near-black polished dark stone with faint reflections, ceiling lost in shadow. A single narrow shaft of cool pale daylight falls diagonally from a high unseen window on the right, lighting a patch of the floor and the lower right wall; fine dust in the light. Colour palette: deep teal, prussian blue, slate, ink black, chalk white. Painterly realism, moody and still.

## Room 3 — Red Dress (Galper3)

A bright, airy sunlit townhouse parlor designed around the painting's palette: pale cool alabaster-grey plaster walls above low cool dove-grey / silver-sage painted wood wainscoting, warm honey-walnut floorboards, and a bright worn antique ivory-cream Persian rug patterned with cobalt blue, navy, sage green, and subtle coral-red floral borders covering the center of the floor. Crisp warm afternoon sunlight pours from tall French windows along the right wall, casting sharp parallelograms of light across the floorboards and lower left wall. A single sleek warm honey-walnut open-armchair stands against the left wall. Clean uninterrupted plaster back wall above the low wainscoting. Colour palette: bright ivory, cool dove-grey, warm honey walnut, cobalt navy, coral red. Painterly architectural realism.

## Room 4 — Evening, Across the Water (Galper4)

A quiet modern room at dusk: smooth plaster walls washed in pale lilac and dusty rose evening light, a smooth pale concrete floor reflecting a soft pink-violet glow, cool periwinkle-blue shadows in the corners. A long horizontal strip window runs along the upper left wall, showing a lavender and salmon sunset sky with ragged periwinkle clouds above a dark distant city skyline reflected in still water. Colour palette: lilac, dusty pink, periwinkle, slate blue, off-white. Painterly realism, calm and airy.

## Room 5 — Signal (Galper5)

A rustic farmhouse room at golden hour: warm sunlit lime-plaster walls in honey and pale ochre with brushy texture, worn wide-plank wooden floor in weathered grey-brown, exposed pale ceiling beams. A wide window in the left wall looks out over flat green marshland and a dramatic sunset sky of yellow, peach and violet-grey clouds; long warm bands of golden light streak across the floor and up the right wall. Colour palette: honey gold, ochre, violet grey, meadow green, cream. Painterly realism.

## Room 6 — Headwind (Galper6)

A cool, airy minimalist concrete room: pale blue-grey board-formed concrete walls, polished light grey concrete floor, a long skylight running down the center of the ceiling showing a bright cerulean sky with streaky white clouds, bluish daylight pooling on the floor. A low horizontal slot window in the left wall reveals a glimpse of a calm mountain lake under the same sky. Colour palette: cerulean, steel blue, pale grey, white, a touch of warm sand. Painterly realism, crisp and serene.

## Room 7 — Green Sofa (Galper7)

A warm, intimate domestic room: walls of soft warm beige and blush-pink plaster with gentle grey shadows and loose brushy texture, warm pale oak floorboards, a plain white ceiling. A low olive-green velvet daybed with a rumpled white linen sheet stands against the left wall. Soft diffused morning light from an unseen window on the left, warm and quiet. Colour palette: warm beige, blush, olive green, pale oak, linen white. Painterly realism.

## Room 8 — Yellow (Galper8)

A bold, saturated room: walls painted deep viridian forest green with brushy darker and lighter patches, a saffron-yellow and ochre painted wooden floor, and a large square skylight in the ceiling filled with pale blue sky and soft white clouds, throwing a strong bright square of warm sunlight onto the yellow floor. Cool blue-tinted shadows along the walls. Colour palette: forest green, saffron yellow, sky blue, white, a hint of dark navy. Painterly realism, striking and graphic.

---

The full-resolution PNG originals are in `rooms/originals/`; the site loads the
optimised `rooms/roomN.jpg` copies.
