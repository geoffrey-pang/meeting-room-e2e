# Meeting Room E2E

会议室预约演示项目的部署与端到端测试仓库。它把相邻目录中的 Web 和 API 仓库组合为一个可运行应用。

## 一键部署

确保三个仓库目录互为同级目录：

```text
meeting-room-web/
meeting-room-api/
meeting-room-e2e/
```

然后执行：

```bash
docker compose up --build
```

浏览器访问：<http://localhost:8080>

停止服务：

```bash
docker compose down
```

## 端到端验证

```bash
npm ci
npm run stack:up
npm run test:e2e
npm run stack:down
```

测试覆盖会议室查询、预约成功、时间冲突拦截，以及取消预约全流程：
确认界面信息、关闭确认不删除、取消后列表消失、时段释放、重新预约、
重复删除 404、非法 ID 400 和取消隔离性。
