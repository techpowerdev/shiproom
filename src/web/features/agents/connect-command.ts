// จะไปรันใน shell จึงใส่ได้เฉพาะค่าที่ระบบสร้างหรือตรวจแล้ว ห้ามใส่ชื่อที่คนพิมพ์
const serverName = (projectKey: string) => `shiproom-${projectKey.toLowerCase()}`;

export const mcpUrl = (origin: string) => `${origin}/mcp`;

export const connectCommand = (origin: string, projectKey: string, token: string) =>
  `claude mcp add --transport http ${serverName(projectKey)} ${mcpUrl(origin)} --header "Authorization: Bearer ${token}"`;

export const disconnectCommand = (projectKey: string) =>
  `claude mcp remove ${serverName(projectKey)}`;
