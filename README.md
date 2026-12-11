# Gelato POS

Punto de venta local para una heladería colombiana. Permite vender productos armados o directos, cobrar con varios medios, descontar recetas y sabores, cuadrar caja por empleado y consultar la ganancia real en COP. La interfaz usa Vue 3, Pinia y Tailwind CSS. Express procesa las operaciones y guarda los datos en SQLite mediante `better-sqlite3`. Electron permite ejecutar el sistema como aplicación de escritorio. Las imágenes y fuentes son locales.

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

**Cambia los PIN de ejemplo antes de la primera venta.** Cada empleado debe usar su propio perfil de cuatro dígitos para que las operaciones queden a su nombre. Caja puede vender, gestionar pedidos y cuadrar su turno. Administración también gestiona inventario, personal, gastos operativos, reportes y respaldos. Tras cinco intentos fallidos de autorización con PIN de administración se activa un bloqueo temporal. Las cancelaciones de encargos y las anulaciones de ventas comparten ese límite.

En **Configuración** puedes personalizar el nombre comercial, NIT, contacto, dirección, logotipo y mensaje del recibo.

## Operar la heladería

1. **Punto de venta.** Busca un producto o filtra por categoría. En los productos armados, elige el número exacto de bolas y las adiciones. Se puede repetir un sabor. En **Sabores** puedes pausar o reactivar una cubeta.
2. **Cobro.** Ajusta el ticket y pulsa **Cobrar** o **F2**. Elige efectivo, Nequi, Daviplata, transferencia o pago mixto. En efectivo se registra el importe recibido y se calcula el cambio. Para pago mixto, distribuye el total entre los medios utilizados. **Esc** cierra el diálogo.
3. **Tirilla.** Después del pago, selecciona 58 u 80 mm y pulsa **Imprimir**. Configura el mismo ancho en el controlador de la impresora y desactiva los encabezados y pies del navegador. Puedes reimprimir desde el historial.
4. **Inventario.** Administración registra surtidos, costos y mermas, crea insumos y edita recetas. Al surtir helado, una cubeta equivale a 45 bolas. El costo se introduce por bola. El Kardex identifica el insumo, la cantidad, el motivo, el usuario y la fecha.
5. **Caja y turnos.** Registra gastos o ingresos extra. Al cerrar, compara el conteo físico con la base más las ventas en efectivo y los ingresos extra, menos los gastos. Los pagos digitales se muestran por separado. El cierre guarda el arqueo y su diferencia.
6. **Reportes.** Filtra por día, semana, mes, fechas o empleado en horario de Colombia. La ganancia usa el costo de los insumos al momento de la venta. El efectivo en cajas abiertas es el saldo actual de los turnos seleccionados. La administradora puede exportar el reporte CSV y un respaldo SQLite completo.

Cada cobro registra venta, pagos, consumos de inventario y saldo del turno en una sola transacción. La API calcula los precios y verifica existencias al confirmar. Si falta un insumo, devuelve el motivo y el ticket sigue disponible. Reintentar el mismo cobro conserva el identificador de la venta.

La anulación exige motivo y PIN de administración. La administradora puede anular desde **Reportes** y el cajero puede solicitar autorización en **Caja y turnos → Mis ventas**. Se reintegran las cantidades originalmente descontadas, incluso si la receta cambió. La anulación se refleja en el historial, los reportes y el Kardex. Al anular una venta de un turno anterior, el arqueo conserva el conteo y los saldos registrados al cierre. La anulación histórica actúa sobre el reporte y el inventario de esa venta.

### Combos y descuentos

Crea un producto de categoría **Combos**, define su precio y agrega a la receta las cantidades de cada insumo. Configura promociones por producto, día y franja horaria, por ejemplo un dos por uno. El cobro aplica las promociones vigentes. Los descuentos manuales requieren autorización con PIN de administración.

### Inventario, lotes y mermas

- **Surtido.** Cada compra crea un lote con su cantidad, costo de compra, fecha de ingreso y vencimiento opcional. Al actualizar desde una instalación anterior, cada insumo con saldo positivo recibe un lote inicial con su saldo, costo y vencimiento.
- **Costo promedio ponderado.** Si quedan 10 unidades a $1.000 y compras 5 a $1.600, el valor total es $18.000 y el nuevo costo unitario es $1.200. Con saldo cero se usa el costo de compra. Con saldo positivo y costo de compra positivo se redondea el promedio a dos decimales.
- **Vencimientos.** Abre **Lotes activos** para consultar cantidades y fechas. Las ventas, mermas y ajustes negativos consumen primero lo que vence antes (FEFO). A igual fecha sale primero el lote de menor identificador. Los lotes sin fecha se usan al final. Al anular una venta registrada con lotes, el sistema repone las cantidades en sus lotes originales.
- **Mermas.** Revisa las alertas de vencidos y próximos a vencer en siete días. Retira el producto vencido y registra la cantidad, causa y motivo de la pérdida. El reporte separa las mermas, como derretido y vencimiento, y descuenta su costo de la ganancia.
- **Pronóstico.** Se divide el consumo de cada insumo entre los días con alguna venta completada en toda la heladería durante los últimos 14 días, según la hora colombiana. Si se consumieron 60 bolas en seis días de operación, el ritmo es de 10 por día. Los días sin ventas y las ventas anuladas quedan fuera del cálculo.

### Pedidos y encargos

Registra cliente, detalle, entrega, total y costo estimado de insumos. Puedes recibir un anticipo, añadir abonos y cobrar el saldo en otro turno. Marca el pedido como listo y confirma la entrega. El costo estimado se puede completar al entregar y se reparte entre los cobros en proporción al total del encargo.

Al cancelar un pedido con abonos se requiere turno abierto, PIN de administración y una decisión sobre el dinero.

- **Devolver** registra una salida en efectivo por todo lo abonado en el turno actual. Revierte el ingreso y el costo proporcional en la fecha de devolución. Los arqueos anteriores se conservan.
- **Retener** conserva el ingreso como penalidad sin generar un segundo cobro ni retirar efectivo.

### Estado de resultados y auditoría

La utilidad bruta corresponde a las ventas completadas y los abonos netos de devoluciones, menos el costo de insumos. Para obtener la **ganancia neta real**, el sistema descuenta además los gastos de caja, los gastos operativos activos y el costo de las mermas.

Registra los pagos hechos con dinero del cajón en **Caja y turnos**. Usa **Reportes → Registrar gasto fijo** para pagos de administración como arriendo, nómina y mantenimiento. Evita registrar el mismo pago en ambos módulos. Para corregir un gasto operativo, pulsa **Anular** e indica un motivo de al menos cuatro caracteres. El registro conserva motivo, responsable y fecha. Los totales, las categorías y el CSV excluyen los gastos anulados.

Los reportes permiten comparar períodos, consultar ventas por hora, productos y sabores destacados, márgenes y mermas. La auditoría por empleado muestra ventas, descuentos, anulaciones y diferencias de caja. Las alertas ayudan a identificar operaciones para revisar con su responsable.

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

### Acceso móvil y ruta `#/movil`

La interfaz web se adapta a pantallas pequeñas. En esta versión de `main`, abrir `#/movil` con una sesión activa muestra el punto de venta habitual. El panel remoto independiente no está disponible en esta versión. Con el valor predeterminado de `GELATO_HOST` solo el equipo local puede acceder al servidor. Mantén la base y la API fuera de internet.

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

En **Configuración → Respaldo automático**, guarda una carpeta y usa **Probar respaldo ahora**. Puedes activar una copia al cerrar cada turno. El sistema conserva hasta 30 copias automáticas. Revisa la fecha y el resultado del último respaldo. Si dejas la ruta vacía, comprueba la carpeta efectiva bajo **Copias disponibles**.

Guarda una copia fuera del equipo, en una memoria USB o en una carpeta sincronizada con Google Drive o OneDrive. La advertencia se basa en el nombre de la ruta o la letra de unidad. Comprueba que la sincronización se haya completado y protege el acceso a los archivos, que contienen datos del negocio y de los empleados.

### Restaurar una copia

1. Detén los cobros en todos los equipos. Como administrador, abre **Configuración → Copias disponibles**. Si descargaste la copia desde Reportes, coloca su archivo `.db` en la carpeta configurada y vuelve a abrir la vista.
2. Verifica nombre y fecha, pulsa **Restaurar** y confirma dos veces. Solo utiliza copias de confianza. Se reemplazarán también los usuarios y PIN por los de la copia.
3. El sistema comprueba la integridad de SQLite y la compatibilidad de las tablas. Antes de cambiar los datos, guarda el estado actual en `pre-restore-YYYYMMDD-HHMMSS.db` en la misma carpeta. La restauración usa una transacción y conserva la carpeta de respaldos actual.
4. Vuelve a iniciar sesión y comprueba el último turno, las ventas y el inventario. Todas las sesiones se cierran al restaurar. Para volver al estado anterior, selecciona la copia preventiva correspondiente y repite el proceso.

## Pruebas

```sh
npm test
```

Las pruebas de integración usan bases temporales. Cubren permisos, pago mixto, reintentos, stock insuficiente, costos históricos, anulación, cierre, movimientos, edición de recetas, migraciones, CSV, encargos, devoluciones, bloqueo de PIN, costos ponderados, lotes FEFO, pronóstico por días con ventas, anulación auditada de gastos y recuperación desde una copia preventiva.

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
