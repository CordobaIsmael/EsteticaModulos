# Arquitectura Técnica — EsteticaModulos

Este documento establece las convenciones obligatorias del proyecto **EsteticaModulos** (plataforma SaaS multi-tenant y modular para centros de estética). Toda fase posterior (Fase 1+) debe respetar estrictamente estas reglas.

---

## 1. Arquitectura: Monolito Modular

El código en `src/` se organiza en cuatro capas bien delimitadas:

```text
src/
├── app/          # Capa de entrega Next.js App Router (Pages, Layouts, Server Actions, Route Handlers)
├── core/         # Núcleo transversal multi-tenant (no contiene lógica de negocio de módulos)
│   ├── audit/    # Trazabilidad centralizada (AuditLog)
│   ├── auth/     # Password hashing (crypto.scrypt), sesiones en DB, guardas requireAuth/requireSuperAdmin
│   ├── db/       # Cliente Prisma singleton
│   ├── modules/  # Registro tipado de módulos, grafo de dependencias y guardas requireModule()
│   ├── storage/  # Contrato StorageProvider (siempre URLs firmadas temporales) + adaptador local
│   ├── tenant/   # Contexto multi-tenant (requireTenantAccess) y servicios de aprovisionamiento
│   └── errors.ts # Jerarquía de errores de dominio con códigos HTTP
├── modules/      # Módulos de negocio autocontenidos (se incorporan desde Fase 1+)
└── shared/       # Primitivos reutilizables sin lógica de negocio
    ├── lib/      # Utilidades puras (money.ts, date.ts, slug.ts, utils.ts)
    ├── types/    # Tipos TypeScript compartidos
    └── ui/       # Componentes shadcn/ui + Tailwind CSS
```

### Regla de dependencias entre capas
- `src/shared/` **no** puede importar de `src/core/`, `src/modules/` ni `src/app/`.
- `src/core/` **no** puede importar de `src/modules/`.
- Un módulo en `src/modules/<modulo>/` puede importar de `src/core/` y `src/shared/`. Si necesita interactuar con otro módulo, debe hacerlo únicamente a través de su interfaz pública (`service.ts`) y respetando el grafo de dependencias declarado en `src/core/modules/registry.ts`.

---

## 2. Routing Multi-Tenant y Política Post-Login

- **Espacio de cada estética:** `/t/[slug]/...` (ej. `/t/estetica-demo/dashboard`, `/t/estetica-demo/agenda`).
- **Consola Super Admin:** `/admin` y `/admin/tenants/[tenantId]`.
- **Selector de estética:** `/select-tenant`.
- **Política post-login (`resolvePostLoginRedirect`):**
  1. Si el usuario tiene **1 sola membresía activa** en una estética activa → redirige a `/t/[slug]/dashboard`.
  2. Si tiene **más de 1 membresía activa** → redirige a `/select-tenant`.
  3. Si es `SUPER_ADMIN` sin membresías activas → redirige a `/admin`.
  4. En caso contrario → redirige a `/no-access`.

---

## 3. Reglas Innegociables de Aislamiento Multi-Tenant

1. **NUNCA confiar en un `tenantId` enviado desde el cliente** (body, query string o hidden input). El tenant activo se resuelve en servidor a partir del `[slug]` de la ruta validado contra la base de datos mediante `requireTenantAccess(slug)`.
2. **TODA consulta Prisma sobre tablas tenant-scoped DEBE filtrar explícitamente por `tenantId`** proveniente del contexto validado (`access.tenant.id`).
3. **`requireTenantAccess(slug, options)` valida siempre tres estados:**
   - `user.isActive === true`
   - `tenant.isActive === true`
   - `membership.isActive === true` (revocación inmediata por estética sin afectar otras membresías ni historial)
4. **Modo Soporte (`SUPER_ADMIN`):**
   - Un `SUPER_ADMIN` sin `TenantMembership` puede ingresar a cualquier `/t/[slug]` activo con permisos equivalentes a `OWNER`.
   - El layout muestra obligatoriamente un banner visible de **Modo Soporte**.
   - El acceso y las operaciones quedan registradas en `AuditLog`.

---

## 4. Autenticación y Sesiones

- **Contraseñas:** hasheadas exclusivamente con `crypto.scrypt` nativo de Node.js (salt aleatorio de 16 bytes, clave derivada de 64 bytes) y verificadas con `crypto.timingSafeEqual` (`src/core/auth/password.ts`).
- **Sesiones:** almacenadas en base de datos (modelo `Session`, guardando únicamente el hash SHA-256 del token en `tokenHash`) y entregadas en cookie `em_session` (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` en producción).
- **Revocación instantánea:** desactivar un `User`, desactivar una `TenantMembership` o eliminar filas de `Session` surte efecto inmediato en la siguiente request.

---

## 5. Sistema de Módulos (Feature Flags y Dependencias)

El registro canónico vive en `src/core/modules/registry.ts`.

| Módulo (`ModuleKey`) | Ruta base | Dependencias directas |
| --- | --- | --- |
| `CATALOG` | `catalog` | `[]` |
| `CLIENTS` | `clients` | `[]` |
| `INVENTORY` | `inventory` | `[]` |
| `AGENDA` | `agenda` | `CATALOG`, `CLIENTS` |
| `CLINICAL_RECORDS` | `clinical-records` | `CLIENTS` |
| `PACKS` | `packs` | `CATALOG`, `CLIENTS` |
| `BILLING` | `billing` | `CATALOG`, `CLIENTS` |
| `COMMISSIONS` | `commissions` | `CATALOG`, `AGENDA`, `BILLING` |
| `RETENTION` | `retention` | `CLIENTS`, `AGENDA` |

### Contratos obligatorios
- **En administración (`setTenantModuleEnabled`):** el backend bloquea estrictamente activar un módulo si falta alguna dependencia (directa o transitiva) y bloquea desactivar un módulo si otro módulo activo depende de él.
- **En runtime (`requireModule(tenantId, moduleKey)`):** valida que el tenant esté activo, que el módulo esté habilitado y que todas sus dependencias transitivas sigan habilitadas. Debe invocarse en toda Page, Server Action y Route Handler del módulo.
- **En navegación:** el sidebar solo renderiza módulos efectivamente habilitados (`getNavigationModulesForTenant`).

---

## 6. Convenciones de Moneda, Fechas y Storage

### Moneda (`src/shared/lib/money.ts`)
- En PostgreSQL/Prisma, **todo monto monetario se persiste como `BigInt` en centavos** con sufijo `*Cents` (ej. `priceCents`, `totalCents`).
- Al cruzar al dominio TypeScript o serializar JSON (Server ↔ Client), convertir siempre con `bigintCentsToSafeNumber()` (que valida `Number.isSafeInteger`).
- Para formateo en UI usar `formatCents(cents, tenant.currency)`.
- Para prorrateos exactos sin pérdida de centavos (packs de sesiones, comisiones, descuentos) usar `allocateCents(totalCents, parts)` o `allocateCentsByWeights(totalCents, weights)`.

### Fechas y Timezone (`src/shared/lib/date.ts`)
- PostgreSQL almacena todos los timestamps en **UTC**.
- Toda visualización, corte diario y agrupación calendario debe usar `tenant.timezone` (default `"America/Argentina/Buenos_Aires"`) mediante `formatDateInTenantTz`, `formatTimeInTenantTz`, `formatDateTimeInTenantTz` y `getTenantDateKey`.

### Storage Privado (`src/core/storage/`)
- Todo archivo sensible (fotos clínicas, consentimientos, adjuntos) se gestiona mediante `StorageProvider` (`getStorageProvider()`).
- **Regla de seguridad:** nunca asumir ni generar URLs públicas permanentes. Toda lectura de archivo se realiza a través de `getSignedUrl(key, expiresInSeconds)` y las claves deben prefijarse con `tenants/<tenantId>/...`.

---

## 7. Checklist para Agregar un Módulo en Fase 1+

1. Crear carpeta autocontenida `src/modules/<module-slug>/` con `schemas.ts`, `service.ts`, `actions.ts` y `components/`.
2. Agregar los modelos Prisma con `tenantId String` + índice compuesto por `tenantId` y relación a `Tenant`.
3. En cada Page, Server Action y Route Handler:
   - Resolver contexto con `const access = await requireTenantAccess(slug, { roles })`.
   - Validar feature flag con `await requireModule(access.tenant.id, "<MODULE_KEY>")`.
   - Validar inputs con Zod.
   - Registrar acciones críticas en `AuditLog` (`recordAuditLog`).
4. Conectar las rutas bajo `src/app/t/[slug]/<routeSlug>/...` reemplazando el placeholder de Fase 0.
5. Agregar tests unitarios y de integración con Vitest validando aislamiento multi-tenant y bloqueo cuando el módulo está apagado.
