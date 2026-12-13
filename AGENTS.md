# Afterbell UX policy

- Keep the headline first in landing and section copy. Omit decorative labels above it.
- Keep related actions in one horizontal row at 320px and wider. Use the shared `.action-row` class, with the main action first and a quieter secondary treatment. Keep button captions short and allow them to wrap inside the button when necessary.
- Keep primary touch actions at least 44px tall. Check the smallest viewport before adjusting spacing or text size.
- Run `npm run check:ui` after changing frontend layout. It checks DOM geometry at 320, 390, and 1440px. The page must have 0px horizontal overflow. Related buttons may vary by at most 1px at their top edges.
- Reuse the established buttons, colors, and type scale. Check the actual reference on desktop and mobile when the task cites one.
- Use local Roboto for the interface and chart labels. Keep the solid hero and UI monochrome. Use mint and coral for rising and falling chart data, volume and signed market changes. Keep the signs and line styles visible.
- Separate content with surface contrast and spacing. Reserve glass effects for navigation, toolbars, and transient controls. Use opaque surfaces when reduced transparency or increased contrast is requested.
