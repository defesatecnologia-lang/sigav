import {
  CustodyEventType,
  EvidenceCustodyService,
} from "./evidence-custody.service";

function makeFakePrisma() {
  const store: Array<Record<string, unknown> & { sequence: number }> = [];
  const tx = {
    evidenceCustodyEvent: {
      findFirst: jest.fn(
        async ({ where }: { where: { fileId: string } }) => {
          const rows = store.filter((r) => r.fileId === where.fileId);
          if (rows.length === 0) return null;
          const last = [...rows].sort((a, b) => b.sequence - a.sequence)[0];
          return { sequence: last.sequence, eventHash: last.eventHash };
        },
      ),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { ...data, id: `evt-${store.length + 1}` };
        store.push(row as never);
        return row;
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (cb: (txArg: unknown) => unknown) =>
      cb(tx as unknown),
    ),
    evidenceCustodyEvent: {
      findMany: jest.fn(async ({ where }: { where: { fileId: string } }) =>
        store
          .filter((r) => r.fileId === where.fileId)
          .sort((a, b) => a.sequence - b.sequence),
      ),
    },
  };
  return { prisma, store };
}

describe("EvidenceCustodyService", () => {
  it("encadeia sequence/prior hash por arquivo e verifica a cadeia", async () => {
    const { prisma } = makeFakePrisma();
    const service = new EvidenceCustodyService(prisma as never);

    const first = await service.append({
      fileId: "f1",
      shareId: "s1",
      eventType: CustodyEventType.EXTRACTION,
      actorName: "Operador",
      occurredAt: new Date("2026-01-01T10:00:00.000Z"),
      fileSha256: "abc",
    });
    const second = await service.append({
      fileId: "f1",
      shareId: "s1",
      eventType: CustodyEventType.UPLOAD,
      actorId: "u1",
      actorName: "operador",
      occurredAt: new Date("2026-01-01T11:00:00.000Z"),
      fileSha256: "abc",
    });

    expect(first.sequence).toBe(1);
    expect(first.previousEventHash).toBe("0".repeat(64));
    expect(second.sequence).toBe(2);
    expect(second.previousEventHash).toBe(first.eventHash);
    expect(second.eventHash).not.toBe(first.eventHash);
    await expect(service.verifyChain("f1")).resolves.toBe(true);
  });

  it("cadeias de arquivos distintos são independentes", async () => {
    const { prisma } = makeFakePrisma();
    const service = new EvidenceCustodyService(prisma as never);
    await service.append({
      fileId: "f1",
      shareId: "s1",
      eventType: CustodyEventType.UPLOAD,
      occurredAt: new Date(),
    });
    const other = await service.append({
      fileId: "f2",
      shareId: "s1",
      eventType: CustodyEventType.UPLOAD,
      occurredAt: new Date(),
    });
    expect(other.sequence).toBe(1);
    expect(other.previousEventHash).toBe("0".repeat(64));
  });
});
