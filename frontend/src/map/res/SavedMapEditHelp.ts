export const SavedMapEditHelp = `
## Editing a saved floor

This page edits the floor the robot has loaded. Tap a room on the map, or pick it from the room list, to see what you can change.

### Rooms

- **Rename** and **Floor type** change the room's name and its floor material. A wood floor can also carry a direction.
- **Cleaning** sets the room's place in full-floor cleaning and its fan speed, water and number of passes.
  Home applies these settings when it starts cleanups with room-specific settings.
- **Hide this room** makes full-floor cleaning skip the room. Showing it again puts it last in the cleaning order,
  and the robot may reset its cleaning settings.
- A hidden room can carry a **floor switch**. If a full-floor clean finds the robot in that room,
  Valetudo stops the run, loads the floor you picked and starts a full clean there.

### Shape and restrictions

In **Rooms**, select one room and use **Cutting line** to split it. Select two neighbouring rooms and use **Join** to merge them.
Hidden rooms appear dimmed and carry a "Hidden" label.

Switch the map to **Restrictions** to add virtual walls, no-go areas and no-mop areas, then **Save** them.

Shape and restriction changes need the robot on its dock. Cleaning settings, order and visibility can also change while it is idle.
`;
