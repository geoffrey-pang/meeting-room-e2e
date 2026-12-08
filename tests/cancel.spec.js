import crypto from "node:crypto";
import { expect, test } from "@playwright/test";

// Keep the cancel scenarios in a date range that does not collide with the
// existing booking scenarios (which use 30 + randomInt(20_000)).
const cancelRunOffset = 21_000 + crypto.randomInt(4_000);

function futureDate(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function uniqueFutureDate() {
  return futureDate(cancelRunOffset + crypto.randomInt(500));
}

function uniqueTitle(prefix) {
  return `${prefix} ${Date.now()}-${crypto.randomInt(1_000_000)}`;
}

test("取消预约：核对确认信息、释放时段并重新预约同一时段", async ({ page }) => {
  const date = uniqueFutureDate();
  const title = uniqueTitle("待取消预约");
  const rebookTitle = uniqueTitle("重新预约");
  let deleteRequests = 0;

  page.on("request", (request) => {
    if (
      request.method() === "DELETE"
      && request.url().includes("/api/reservations/")
    ) {
      deleteRequests += 1;
    }
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: /找一间刚刚好的/ })).toBeVisible();
  await expect(page.getByTestId("api-status")).toContainText("服务连接正常");

  // 1. 查询一个未来日期的空闲会议室
  await page.getByTestId("date-input").fill(date);
  await page.getByTestId("start-time").fill("09:00");
  await page.getByTestId("end-time").fill("10:00");
  await page.getByTestId("refresh-rooms").click();

  const room = page.getByTestId("room-card").filter({ hasText: "海棠厅" });
  await expect(room).toContainText("可预约");
  await room.getByRole("button", { name: "选择这间" }).click();

  // 2. 创建一条唯一预约
  await page.getByTestId("meeting-title").fill(title);
  await page.getByTestId("organizer").fill("端到端测试");
  await page.getByTestId("submit-booking").click();

  // 3. 确认预约出现在当日列表
  await expect(page.getByTestId("toast")).toContainText("预约成功");
  const row = page.getByTestId("reservation-row").filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(page.getByTestId("reservation-list")).toContainText(title);
  await expect(room).toContainText("时段冲突");

  // 4. 点击取消预约，核对确认界面中的主题、会议室和时段
  const cancelButton = row.getByRole("button", { name: `取消预约：${title}` });
  await expect(cancelButton).toBeVisible();
  await cancelButton.click();

  const dialog = page.getByTestId("cancel-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("cancel-title")).toHaveText(title);
  await expect(page.getByTestId("cancel-room")).toHaveText("海棠厅");
  await expect(page.getByTestId("cancel-slot")).toHaveText("09:00–10:00");
  await expect(dialog).toContainText("会议主题");
  await expect(dialog).toContainText("会议室");
  await expect(dialog).toContainText("时段");

  // 关闭确认界面（Escape / 返回）不得发送 DELETE
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(row).toBeVisible();
  await expect(room).toContainText("时段冲突");
  expect(deleteRequests).toBe(0);

  await cancelButton.click();
  await expect(dialog).toBeVisible();
  await page.getByTestId("dismiss-cancel").click();
  await expect(dialog).toBeHidden();
  await expect(row).toBeVisible();
  await expect(room).toContainText("时段冲突");
  expect(deleteRequests).toBe(0);

  // 5. 确认取消，断言 DELETE 204 空响应
  await cancelButton.click();
  await expect(dialog).toBeVisible();
  const deleteResponsePromise = page.waitForResponse((response) => (
    response.request().method() === "DELETE"
    && new URL(response.url()).pathname.startsWith("/api/reservations/")
    && response.status() === 204
  ));
  await page.getByTestId("confirm-cancel").click();
  const deleteResponse = await deleteResponsePromise;
  expect(deleteResponse.status()).toBe(204);
  expect(await deleteResponse.text()).toBe("");
  expect(deleteRequests).toBe(1);

  // 6. 验证预约从页面消失
  await expect(page.getByTestId("toast")).toContainText("预约已取消");
  await expect(page.getByTestId("reservation-list")).not.toContainText(title);

  // 7. 验证原会议室和时段恢复可预约
  await expect(room).toContainText("可预约");

  // 8. 重新预约同一会议室和时段
  await room.getByRole("button", { name: "选择这间" }).click();
  await page.getByTestId("meeting-title").fill(rebookTitle);
  await page.getByTestId("organizer").fill("端到端测试");
  await page.getByTestId("submit-booking").click();

  await expect(page.getByTestId("toast")).toContainText("预约成功");
  await expect(page.getByTestId("reservation-list")).toContainText(rebookTitle);
  await expect(
    page.getByTestId("reservation-row").filter({ hasText: rebookTitle })
  ).toBeVisible();
  await expect(room).toContainText("时段冲突");
});

test("重复删除返回 404，非法 ID 返回 400，且取消一条不影响其他预约", async ({ request }) => {
  const date = uniqueFutureDate();
  const firstTitle = uniqueTitle("取消预约A");
  const secondTitle = uniqueTitle("保留预约B");

  async function createReservation(roomId, title) {
    const response = await request.post("/api/reservations", {
      data: {
        roomId,
        date,
        startTime: "15:00",
        endTime: "16:00",
        organizer: "接口测试",
        title
      }
    });
    expect(response.status()).toBe(201);
    return (await response.json()).reservation;
  }

  const first = await createReservation("haitang", firstTitle);
  const second = await createReservation("xinghe", secondTitle);

  // 9. 删除成功返回 204 空响应
  const deleteFirst = await request.delete(`/api/reservations/${first.id}`);
  expect(deleteFirst.status()).toBe(204);
  expect(await deleteFirst.text()).toBe("");

  // 重复删除同一预约返回 404，并精确匹配错误体
  const duplicate = await request.delete(`/api/reservations/${first.id}`);
  expect(duplicate.status()).toBe(404);
  await expect(duplicate.json()).resolves.toEqual({
    error: "预约不存在或已取消"
  });

  // 10. 取消一条预约不影响其他预约：B 仍在列表，且 B 的会议室/时段仍占用
  const listResponse = await request.get(`/api/reservations?date=${date}`);
  expect(listResponse.status()).toBe(200);
  const titles = (await listResponse.json()).reservations.map((item) => item.title);
  expect(titles).toContain(secondTitle);
  expect(titles).not.toContain(firstTitle);

  const roomsResponse = await request.get(
    `/api/rooms?date=${date}&startTime=15:00&endTime=16:00`
  );
  expect(roomsResponse.status()).toBe(200);
  const rooms = (await roomsResponse.json()).rooms;
  expect(rooms.find((room) => room.id === "haitang")).toMatchObject({
    available: true
  });
  expect(rooms.find((room) => room.id === "xinghe")).toMatchObject({
    available: false
  });

  // 已删除的会议室/时段可以重新预约
  const rebook = await request.post("/api/reservations", {
    data: {
      roomId: "haitang",
      date,
      startTime: "15:00",
      endTime: "16:00",
      organizer: "接口测试",
      title: uniqueTitle("接口重新预约")
    }
  });
  expect(rebook.status()).toBe(201);

  // 非法 ID 返回 400 可读错误，且不泄露堆栈/内部路径
  const invalid = await request.delete("/api/reservations/not-a-uuid");
  expect(invalid.status()).toBe(400);
  const invalidBody = await invalid.json();
  expect(typeof invalidBody.error).toBe("string");
  expect(invalidBody.error.length).toBeGreaterThan(0);
  expect(invalidBody.error).not.toMatch(/\/workspace|app\.js|\bat\s|Error:/);

  // 清理保留预约 B（通过真实 API，不直接改内存）
  const cleanup = await request.delete(`/api/reservations/${second.id}`);
  expect(cleanup.status()).toBe(204);
});

test("取消一条预约不影响其他预约（UI 隔离性）", async ({ page, request }) => {
  const date = uniqueFutureDate();
  const keepTitle = uniqueTitle("保留预约");
  const cancelTitle = uniqueTitle("取消预约");

  // 预先通过真实 API 创建一条同日的其他会议室预约
  const keepResponse = await request.post("/api/reservations", {
    data: {
      roomId: "xinghe",
      date,
      startTime: "11:00",
      endTime: "12:00",
      organizer: "接口测试",
      title: keepTitle
    }
  });
  expect(keepResponse.status()).toBe(201);
  const keepId = (await keepResponse.json()).reservation.id;

  await page.goto("/");
  await expect(page.getByTestId("api-status")).toContainText("服务连接正常");
  await page.getByTestId("date-input").fill(date);
  await page.getByTestId("start-time").fill("11:00");
  await page.getByTestId("end-time").fill("12:00");
  await page.getByTestId("refresh-rooms").click();

  const haitang = page.getByTestId("room-card").filter({ hasText: "海棠厅" });
  const xinghe = page.getByTestId("room-card").filter({ hasText: "星河厅" });
  await expect(haitang).toContainText("可预约");
  await expect(xinghe).toContainText("时段冲突");
  await expect(
    page.getByTestId("reservation-row").filter({ hasText: keepTitle })
  ).toBeVisible();

  await haitang.getByRole("button", { name: "选择这间" }).click();
  await page.getByTestId("meeting-title").fill(cancelTitle);
  await page.getByTestId("organizer").fill("端到端测试");
  await page.getByTestId("submit-booking").click();

  const cancelRow = page.getByTestId("reservation-row").filter({ hasText: cancelTitle });
  await expect(cancelRow).toBeVisible();
  await expect(haitang).toContainText("时段冲突");

  await cancelRow.getByRole("button", { name: `取消预约：${cancelTitle}` }).click();
  const deleteResponsePromise = page.waitForResponse((response) => (
    response.request().method() === "DELETE"
    && new URL(response.url()).pathname.startsWith("/api/reservations/")
    && response.status() === 204
  ));
  await page.getByTestId("confirm-cancel").click();
  const deleteResponse = await deleteResponsePromise;
  expect(deleteResponse.status()).toBe(204);

  await expect(cancelRow).toBeHidden();
  await expect(
    page.getByTestId("reservation-row").filter({ hasText: keepTitle })
  ).toBeVisible();
  await expect(page.getByTestId("reservation-list")).not.toContainText(cancelTitle);
  await expect(haitang).toContainText("可预约");
  await expect(xinghe).toContainText("时段冲突");

  // 清理保留预约（通过真实 API，不直接改内存）
  const cleanup = await request.delete(`/api/reservations/${keepId}`);
  expect(cleanup.status()).toBe(204);
});
