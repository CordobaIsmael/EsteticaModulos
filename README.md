# EsteticaModulos

Plataforma SaaS **multi-tenant y modular** para centros de estética. Cada estética opera en su propio espacio aislado (`/t/[slug]`) activando únicamente los módulos contratados.

> Documentación de arquitectura y convenciones para todas las fases: ver [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Stack (Fase 0)

- **Framework:** Next.js 16 (App Router) + React 19 + TypeScript (`strict: true`)
- **UI:** Tailwind CSS v4 + shadcn/ui (mobile-first, PWA manifest en `src/app/manifest.ts`)
- **Base de datos y ORM:** PostgreSQL 16 (`docker-compose.yml`) + Prisma 6
- **Validación:** Zod
- **Testing y calidad:** Vitest + ESLint + `tsc --noEmit`

## Cómo levantar el proyecto en local

1. **Clonar el repositorio e instalar dependencias:**
   ```bash
   npm install
   ```

2. **Configurar variables de entorno:**
   ```bash
   cp .env.example .env
   ```

3. **Levantar PostgreSQL 16 con Docker Compose:**
   ```bash
   docker compose up -d --wait
   ```

4. **Generar cliente Prisma, aplicar migraciones y correr el seed idempotente:**
   ```bash
   npx prisma generate
   npx prisma migrate dev
   npm run db:seed
   ```

5. **Iniciar el servidor de desarrollo:**
   ```bash
   npm run dev
   ```
   Abrir `http://localhost:3000`.

## Credenciales demo (creadas por `prisma/seed.ts`)

| Rol | Email | Contraseña | Acceso inicial |
| --- | --- | --- | --- |
| `SUPER_ADMIN` | `admin@esteticamodulos.local` | `SuperAdmin123!` | `/admin` (y Modo Soporte en cualquier `/t/[slug]`) |
| `OWNER` (también atiende) | `duena@esteticademo.local` | `OwnerDemo123!` | `/t/estetica-demo/dashboard` + `/mi-agenda` |
| `RECEPTIONIST` | `recepcion@esteticademo.local` | `Recepcion123!` | `/t/estetica-demo/dashboard` (`Catálogo`, `Clientes`, `Agenda`) |
| `PROFESSIONAL` (Laura) | `laura@esteticademo.local` | `ProDemo123!` | `/t/estetica-demo/mi-agenda` (vista cabina anti-fuga) |
| `PROFESSIONAL` (Sofi) | `sofi@esteticademo.local` | `ProDemo123!` | `/t/estetica-demo/mi-agenda` (vista cabina anti-fuga) |

## Scripts de verificación

```bash
npm run lint        # ESLint (Next.js + TypeScript)
npm run typecheck   # tsc --noEmit
npm test            # Vitest (unitarios + integración con PostgreSQL)
npm run build       # Build de producción Next.js
```
