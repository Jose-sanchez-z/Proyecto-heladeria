# Gelato POS

Punto de venta local para una heladería colombiana. Permite vender productos armados o directos, cobrar con varios medios, descontar recetas y sabores, cuadrar caja por empleado y consultar la ganancia real en COP. El servidor Express, la base SQLite, las fotografías y las fuentes se ejecutan en el equipo.

## Usar en Windows

Para instalar Gelato POS en un equipo Windows x64, abre `Gelato-POS-1.0.0-Windows-x64-Setup.exe`. El instalador incluye Electron, la aplicación y SQLite. Después de instalar, abre **Gelato POS** desde el menú Inicio, selecciona tu perfil e ingresa la base de caja. La instalación de escritorio funciona sin instalar Node.js por separado.

Para generar el instalador desde el código fuente, abre PowerShell en la carpeta del proyecto con Node.js 24 LTS instalado y ejecuta:

```powershell
npm ci
npm run package:windows
```

El instalador queda en `release/`. Los datos de cada instalación se guardan en la carpeta de datos del usuario de Windows. Puedes exportar una copia desde **Reportes → Respaldo BD**.

## Instalar y arrancar en modo de desarrollo

Desde la raíz del repositorio, con **Node.js 24 LTS** y npm:

```sh
npm install
npm run dev
```

Abre **http://localhost:3000**. Este comando inicia Vite en el puerto 3000 y la API en el 3001. Vite dirige las solicitudes de la aplicación a la API. La primera ejecución crea automáticamente `data/heladeria.db` en modo WAL, con tres perfiles, nueve sabores, diez productos y sus recetas. Puedes ejecutar `npm run seed` para aplicar las migraciones antes del arranque. El comando conserva los datos ya existentes.

| Perfil inicial | Rol | PIN inicial |
| --- | --- | --- |
| Dueña | Administración | `1234` |
| Empleado 1 | Caja y ventas | `1111` |
| Empleado 2 | Caja y ventas | `2222` |

Entra con un perfil y registra la base de efectivo del cajón. En **Empleados**, la dueña puede crear perfiles, desactivarlos y cambiar los PIN iniciales. Cada perfil puede tener un turno abierto. Al salir de la sesión, el turno sigue disponible para ese empleado.

## Operar la heladería

1. **Punto de venta.** Busca un producto o filtra por categoría. En los productos armados, elige el número exacto de bolas y las adiciones. Se puede repetir un sabor. En **Sabores** puedes pausar o reactivar una cubeta.
2. **Cobro.** Ajusta el ticket y pulsa **Cobrar** o **F2**. Elige efectivo, Nequi, Daviplata, transferencia o pago mixto. En efectivo se registra el importe recibido y se calcula el cambio. Para pago mixto, distribuye el total entre los medios utilizados. **Esc** cierra el diálogo.
3. **Tirilla.** Después del pago, selecciona 58 u 80 mm y pulsa **Imprimir**. Configura el mismo ancho en el controlador de la impresora y desactiva los encabezados y pies del navegador. Puedes reimprimir desde el historial.
4. **Inventario.** Administración registra surtidos, costos y mermas, crea insumos y edita recetas. Al surtir helado, una cubeta equivale a 45 bolas. El costo se introduce por bola. El Kardex identifica el insumo, la cantidad, el motivo, el usuario y la fecha.
5. **Caja y turnos.** Registra gastos o ingresos extra. Al cerrar, compara el conteo físico con la base más las ventas en efectivo y los ingresos extra, menos los gastos. Los pagos digitales se muestran por separado. El cierre guarda el arqueo y su diferencia.
6. **Reportes.** Filtra por día, semana, mes, fechas o empleado en horario de Colombia. La ganancia usa el costo de los insumos al momento de la venta. El efectivo en cajas abiertas es el saldo actual de los turnos seleccionados. La administradora puede exportar el reporte CSV y un respaldo SQLite completo.

Cada cobro registra venta, pagos, consumos de inventario y saldo del turno en una sola transacción. La API calcula los precios y verifica existencias al confirmar. Si falta un insumo, devuelve el motivo y el ticket sigue disponible. Reintentar el mismo cobro conserva el identificador de la venta.

La anulación exige motivo y PIN de administración. La administradora puede anular desde **Reportes** y el cajero puede solicitar autorización en **Caja y turnos → Mis ventas**. Se reintegran las cantidades originalmente descontadas, incluso si la receta cambió. La anulación se refleja en el historial, los reportes y el Kardex. Al anular una venta de un turno anterior, el arqueo conserva el conteo y los saldos registrados al cierre. La anulación histórica actúa sobre el reporte y el inventario de esa venta.

## Uso local y PWA

```sh
npm run build
npm start
```

Abre **http://localhost:3001**. Express sirve la interfaz compilada y la API en el mismo puerto. Con un navegador compatible puedes instalar Gelato POS desde el menú de instalación de aplicaciones. La versión compilada incluye el manifiesto y el service worker, que almacena la interfaz, las fuentes y las imágenes. Se requiere internet para descargar las dependencias durante la instalación. Para operar después, basta con mantener encendido el servidor local o la aplicación de escritorio.

| Variable opcional | Valor predeterminado | Uso |
| --- | --- | --- |
| `GELATO_DB` | `data/heladeria.db` | Ruta de la base en modo web |
| `GELATO_PORT` | `3001` | Puerto de Express y destino del proxy de desarrollo |
| `GELATO_HOST` | `127.0.0.1` | Interfaz de red de Express |

## Escritorio con Electron

Desde la misma instalación:

```sh
npm run desktop
```

Electron compila la interfaz, inicia un servidor privado en un puerto local disponible y abre la ventana de venta. La base de escritorio se guarda como `heladeria.db` en la carpeta de datos de usuario de la aplicación. Esta ubicación es independiente de la base usada por `npm run dev`.

Para crear un instalador en el sistema operativo de destino:

```sh
npm run package:desktop
```

Los artefactos se escriben en `release/`. Los destinos configurados son AppImage en Linux, NSIS en Windows y DMG en macOS. El primer empaquetado descarga herramientas de Electron. En Linux, marca el AppImage como ejecutable antes de abrirlo si tu gestor de archivos lo requiere.

## Respaldo y recuperación

**Reportes → Respaldo BD** descarga una copia consistente con fecha mediante la API de respaldo de SQLite, incluidos los datos pendientes en WAL. **Exportar CSV** incluye las ventas y los totales del filtro activo en UTF-8 para Excel.

Para recuperar un respaldo, cierra el proceso que usa la base. Conserva juntos el archivo actual y sus archivos auxiliares `-wal` y `-shm`, si existen, en una carpeta aparte. Coloca la copia descargada con el nombre `heladeria.db` en la ubicación de datos y vuelve a iniciar Gelato POS. También puedes probar una copia de respaldo en modo web asignando su ruta a `GELATO_DB`.

## Pruebas

```sh
npm test
```

Las pruebas de integración usan bases temporales. Cubren permisos, pago mixto, reintentos, stock insuficiente, costos históricos, anulación, cierre, movimientos, edición de recetas, migraciones, CSV e integridad del respaldo.

```sh
npx playwright install chromium
npm run test:ui
```

La prueba de navegador compila la aplicación, crea un turno, vende un cono con dos sabores y una adición, comprueba el cambio y el recibo, registra un gasto, cierra la caja y anula la venta con autorización. También comprueba la PWA, la navegación móvil y la ausencia de peticiones externas durante la operación. Para usar Chromium ya instalado, configura `CHROMIUM_PATH` con la ruta de su ejecutable.

## Organización

- `backend/database/` contiene migraciones, esquema y catálogo inicial.
- `backend/` contiene Express y los módulos de sesión, caja, ventas, inventario y reportes.
- `frontend/src/` contiene las vistas Vue 3, Pinia, estilos Tailwind, iconos Lucide y gráficos Chart.js.
- `frontend/public/` contiene las fotografías e iconos locales.
- `desktop/` contiene el proceso principal de Electron.
- `tests/` y `checks/` contienen las pruebas de API y navegador.
