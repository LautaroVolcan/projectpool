# Projectpool

Tablero personal para organizar proyectos: cada proyecto es una tarjeta con etiquetas, tareas, links y notas. Funciona en el móvil y en el ordenador, y se instala como app (Compartir → Añadir a pantalla de inicio).

- **App**: este repo, publicado con GitHub Pages. HTML/CSS/JS sin dependencias ni build. Misma estética que Servicios.
- **Datos**: `data.json` en el repo privado `projectpool-data`. La app lo lee y escribe con la API de GitHub usando un token *fine-grained* con Contents: read & write. El token queda guardado solo en el navegador de cada dispositivo.

## Recently

La primera sección muestra los 6 proyectos que se abrieron, editaron o movieron por última vez (`usedAt`), en cualquier dispositivo. Es una vista: los proyectos siguen en su columna. Al buscar o filtrar muestra todos los resultados.

## Sincronización

Se combina proyecto por proyecto y gana la versión más nueva. El contenido (`updatedAt`) y la posición (`movedAt`) se comparan por separado, así que mover una tarjeta en el móvil no pisa lo editado en el ordenador. Un proyecto borrado deja una marca durante 120 días para que el borrado llegue a los demás dispositivos.

## Al cambiar CSS o JS

Subir el número de `?v=` en `index.html` y en `sw.js`, y la `VERSION` de `sw.js`.
