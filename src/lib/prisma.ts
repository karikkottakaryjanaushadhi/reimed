import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

function createClient() {
  const client = new PrismaClient({
    log: ["error", "warn", { emit: "event", level: "query" }],
  });

  if (typeof window === "undefined") {
    client.$on("query", ({ duration }) => {
      if (duration >= 250) console.warn("Slow database query", { durationMs: duration });
    });
  }
  return client;
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? createClient();
if (typeof window === "undefined") globalForPrisma.prisma = prisma;
