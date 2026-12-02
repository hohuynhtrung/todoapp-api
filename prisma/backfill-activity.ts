import { prisma } from "../src/lib/prisma.js";

async function main() {
  if ((await prisma.activityEvent.count()) > 0) {
    console.log(
      "Bảng activity_events đã có dữ liệu, bỏ qua để tránh ghi trùng.",
    );
    return;
  }

  const tasks = await prisma.task.findMany({
    include: { project: { select: { name: true } } },
  });

  const data = tasks.flatMap((t) => {
    const base = {
      userId: t.userId,
      taskId: t.id,
      taskTitle: t.title,
      projectId: t.projectId,
      projectName: t.project?.name ?? null,
    };
    const events = [
      { ...base, action: "ADDED" as const, occurredAt: t.createdAt },
    ];
    if (t.completedAt) {
      events.push({
        ...base,
        action: "COMPLETED" as const,
        occurredAt: t.completedAt,
      });
    }
    return events;
  });

  await prisma.activityEvent.createMany({ data });
  console.log(`Đã tạo ${data.length} sự kiện từ ${tasks.length} task.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
