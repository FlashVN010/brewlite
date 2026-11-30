# BrewLite

BrewLite là ứng dụng đặt cà phê không dùng tiền mặt: khách chọn đồ uống, chọn size/topping, thanh toán bằng ví/thẻ và theo dõi trạng thái đơn. Sản phẩm tối thiểu (MVP) đi từ lúc chọn sản phẩm đến lúc thanh toán.

Đây là bài tập lớn môn **Công nghệ Phần mềm**, Khoa Công nghệ Thông tin, Trường Đại học Sài Gòn (HK I, năm học 2026–2027), làm theo quy trình Agile Scrum.

## Công nghệ

| Phần | Công nghệ |
|---|---|
| Frontend | Next.js (App Router), TypeScript, TailwindCSS, Zustand |
| Backend | NestJS (TypeScript), REST API, JWT |
| Cơ sở dữ liệu | PostgreSQL 16, Prisma ORM |
| Triển khai | Docker, Docker Compose |

## Cấu trúc thư mục

```
brewlite/
├── docker-compose.yml     # Chạy cả 3 service: db, backend, frontend
├── .env.example           # Biến môi trường mẫu cho Docker Compose
├── .env                   # Biến môi trường thật (KHÔNG commit)
├── backend/               # NestJS API
│   ├── Dockerfile
│   ├── prisma/            # schema.prisma, migrations/, seed.ts
│   └── src/
├── frontend/              # Next.js app
│   ├── Dockerfile
│   ├── public/
│   └── src/               # app/, components/, lib/, store/, types/
└── README.md
```

`frontend/` và `backend/` có `package.json` riêng, không dùng chung.

## Cách 1: Chạy bằng Docker Compose (khuyên dùng)

Chỉ cần cài **Docker Desktop**, không cần cài Node.js hay PostgreSQL. Mở Docker Desktop và đợi engine báo **Engine running** trước khi chạy lệnh.

### Bước 1: Clone repo

```bash
git clone https://github.com/FlashVN010/brewlite.git
cd brewlite
```

### Bước 2: Tạo file `.env`

```bash
# Windows (PowerShell / CMD)
copy .env.example .env

# macOS / Linux
cp .env.example .env
```

Mở `.env` và điền giá trị:

```dotenv
POSTGRES_USER=postgres
POSTGRES_PASSWORD=<mật khẩu của bạn>
POSTGRES_DB=myapp
JWT_SECRET=<chuỗi ngẫu nhiên>

# URL mà TRÌNH DUYỆT dùng để gọi backend
NEXT_PUBLIC_API_URL=http://localhost:3001
```

Tạo chuỗi ngẫu nhiên cho `JWT_SECRET` và mật khẩu (nên dùng chuỗi hex để không có ký tự đặc biệt):

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

### Bước 3: Build và chạy

```bash
docker compose up -d --build
```

Lần đầu mất vài phút. Backend tự áp dụng migration khi khởi động. Kiểm tra trạng thái:

```bash
docker compose ps
docker compose logs -f backend
```

Cần thấy `app_db` ở trạng thái `healthy`, `app_backend` và `app_frontend` ở trạng thái `Up`.

### Bước 4: Nạp dữ liệu mẫu (chỉ làm một lần)

```bash
docker compose exec backend npx prisma db seed
```

Seed chạy lặp lại được, không tạo dữ liệu trùng.

Seed có nguyên liệu, công thức S/M/L và topping **minh họa**, không phải định lượng thực tế.
Chạy lại seed không nạp lại tồn kho hoặc ghi đè công thức đã có.

Menu mẫu có 6 sản phẩm, gồm Latte (45.000đ) và Trà sữa (40.000đ).
Hai sản phẩm này dùng lại ảnh minh họa có sẵn. Bấm vào bất kỳ vị trí nào
trên thẻ sản phẩm để mở trang chi tiết và chọn size/topping.
Trang chủ có banner BrewLite với nút “Khám phá menu” dẫn xuống danh sách đồ uống.
Thanh đầu trang nhóm icon giỏ hàng sát nút tài khoản: chưa đăng nhập hiện
“Đăng nhập”, đăng nhập xong trở lại menu và hiện “Lịch sử” để mở đơn hàng đã đặt.
Thêm vào giỏ hiển thị thông báo dấu tick giữa màn hình, tự ẩn sau 2 giây.
Nếu thêm tiếp khi thông báo đang hiện, thời gian hiển thị được tính lại.

Ứng dụng chỉ thanh toán qua VNPAY. Checkout gọi `POST /payments/vnpay/create`
để chuyển sang cổng VNPAY; kết quả được kiểm tra tại `/checkout/vnpay-return`.
Không còn lựa chọn Thẻ/Ví giả lập hoặc API thanh toán giả lập `POST /payments`.
Seed chỉ nạp tài khoản, sản phẩm, nguyên liệu, công thức, topping và khuyến mãi;
không tạo thêm đơn hay giao dịch giả lập, không xóa đơn/thanh toán cũ.

Backend cần `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`, `VNPAY_RETURN_URL` hợp lệ.
`VNPAY_URL` mặc định là cổng sandbox; dùng thông tin merchant do VNPAY cấp,
không dùng các giá trị placeholder. Không commit khóa bí mật vào Git.

Sau khi tạo đơn, URL thanh toán giữ mã đơn để tải lại khi refresh. Khi mở lại
ứng dụng, đăng nhập và vào lịch sử chọn “Thanh toán tiếp” cho đơn chờ thanh toán
hoặc thanh toán thất bại. Trang thanh toán tải đơn của tài khoản hiện tại, giữ
nguyên tổng tiền đã giảm giá và không tạo đơn hay trừ nguyên liệu thêm lần nữa.
Đơn đã thanh toán hoặc đã hủy không được tiếp tục thanh toán qua nút này.
Nếu có đúng một giao dịch VNPAY `PENDING`, “Thanh toán tiếp” mở lại URL của
**cùng giao dịch**, giữ nguyên mã tham chiếu và thời hạn; không tạo payment mới.
URL được lưu ở `Payment.gatewayUrl` (cần chạy migration mới trước khi khởi động backend).
Giao dịch cũ chưa có URL được dựng lại theo mã tham chiếu và thời gian khởi tạo.

Trong lịch sử, khách có thể xác nhận “Hủy đơn” khi đơn đang chờ thanh toán
hoặc thanh toán thất bại. Đơn VNPAY `PAID` chưa được pha chế (và giao dịch
Thẻ/Ví giả lập **đã tồn tại từ trước**) có nút “Hủy đơn”:
ghi nhận `Payment.status = REFUNDED`, thời điểm hoàn tiền,
thu hồi điểm đã cộng và hoàn đúng nguyên liệu đã giữ. Tất cả cùng transaction
với trạng thái `CANCELLED`, không hoàn tiền/kho hoặc trừ điểm lần nữa khi gửi lại.
API `POST /orders/:id/cancel` yêu cầu JWT và kiểm tra chủ đơn; không hủy đơn
đang pha chế/sẵn sàng/hoàn tất. Chỉ cho phép hoàn khi có đúng một giao dịch
`PAID` khớp tổng tiền và không có giao dịch `PENDING`.
**Đây là hoàn tiền mô phỏng cho bài tập, không gọi API Refund VNPAY và không
trả tiền về ngân hàng.** Giao diện dùng nhãn “Hủy đơn”;
nhãn này không có nghĩa là đã gọi API hoàn tiền của VNPAY.
Không dùng luồng hoàn tiền mô phỏng cho giao dịch tiền thật; cần tích hợp
API Refund và đối soát VNPAY trước khi triển khai thực tế.

Sau khi deploy migration và chạy lại seed, `demo@brewlite.vn` có quyền `STAFF`;
khách đăng ký mới mặc định `CUSTOMER`. Tài khoản demo vào “Lịch sử” → “Quản lý đơn”
(`/staff/orders`), bấm “Bắt đầu pha chế” để chuyển `PAID` → `PREPARING`.
API `GET /orders/staff` và `POST /orders/:id/prepare` kiểm tra quyền trong database.
Nếu khách hủy và nhân viên bắt đầu pha chế cùng lúc, chỉ một thao tác thành công.
Chỉ dùng tài khoản/mật khẩu mẫu trên database thử nghiệm, không seed production.

Khi tạo URL VNPAY, hệ thống lưu giao dịch `PENDING` và chặn hủy trong lúc
chưa có kết quả. Callback cập nhật giao dịch đó thành công/thất bại.
Nếu đóng trang trước khi nhận callback, khách vào lịch sử chọn “Kiểm tra thanh toán”.
API `POST /payments/vnpay/reconcile` yêu cầu JWT/chủ đơn, gọi QueryDr của VNPAY,
kiểm tra chữ ký, merchant, mã giao dịch và số tiền trước khi cập nhật.
QueryDr xác nhận thành công → `PAID`, cộng điểm một lần; xác nhận giao dịch lỗi
→ `PAYMENT_FAILED`, cho phép hủy hoặc tạo lượt thanh toán mới.
Lượt cũ đã hết hạn không được gia hạn hay thay bằng giao dịch khác khi chưa
xác nhận kết quả. Timeout, chưa hoàn tất, không tìm thấy giao dịch hoặc chữ ký
không hợp lệ đều giữ nguyên trạng thái, không tự hoàn kho.
VNPAY có giới hạn truy vấn cùng giao dịch trong 5 phút; lỗi được hiển thị để thử lại sau.
`VNPAY_API_URL` có thể cấu hình URL QueryDr; mặc định dùng
`/merchant_webapi/api/transaction` trên cùng máy chủ với `VNPAY_URL`.
Chỉ dùng merchant sandbox hợp lệ khi thử nghiệm; không cần cấu hình IPN public
để dùng đối soát chủ động.

### Bước 5: Sử dụng

- Frontend: http://localhost:3000
- Backend API: http://localhost:3001 (ví dụ `GET /products`)
- Tài khoản mẫu: `demo@brewlite.vn` / `BrewLite123!` (hoặc `customer@brewlite.vn` cùng mật khẩu)

### Lệnh thường dùng

```bash
docker compose up -d              # chạy
docker compose up -d --build      # chạy và build lại khi sửa code
docker compose logs -f backend    # xem log backend (đổi tên service để xem phần khác)
docker compose down               # dừng, giữ dữ liệu DB
docker compose down -v            # dừng và XÓA toàn bộ dữ liệu DB
```

## Cách 2: Chạy dev thủ công (không dùng Docker cho app)

Yêu cầu: Node.js 20 trở lên, npm 10 trở lên, Git, và một PostgreSQL đang chạy (có thể chạy riêng container DB bằng Docker).

> Windows PowerShell: nếu `npm` báo "running scripts is disabled", chạy một lần
> `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` rồi mở lại terminal.

### Cài đặt

```bash
cd backend && npm install
cd ../frontend && npm install
```

### Biến môi trường

`backend/.env`

```dotenv
PORT=3001
JWT_SECRET=change-me-in-production
JWT_EXPIRES_IN=24h
DATABASE_URL=postgresql://postgres:<mật khẩu>@localhost:5432/myapp?schema=public
```

`frontend/.env.local`

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:3001
```

### Khởi tạo CSDL

```bash
cd backend
npx prisma migrate deploy
npx prisma generate
npx prisma db seed
```

### Chạy dev

Mở hai terminal:

```bash
# Terminal 1 — backend, cổng 3001
cd backend
npm run start:dev

# Terminal 2 — frontend, cổng 3000
cd frontend
npm run dev
```

Backend đã bật CORS cho `http://localhost:3000`.

Chỉ báo development “N” của Next.js được ẩn bằng `devIndicators: false`.
Lỗi biên dịch và runtime vẫn được hiển thị bình thường.

### Chạy test

Các file test được gom vào `backend/test/` và `frontend/test/`,
không đặt chung với mã nguồn trong `src/`. Test e2e backend cần PostgreSQL
và biến môi trường backend đã cấu hình.

```bash
cd backend
npm test
```

Chỉ chạy unit test backend (không cần DB):

```bash
npm test -- --testPathIgnorePatterns=e2e-spec
```

Chạy test frontend từ thư mục gốc:

```bash
cd frontend
npm test
```

## Làm việc với CSDL (Prisma)

API sản phẩm không còn trả `stock`. Kho được quản lý bằng `Ingredient.stock`
(g/ml); đặt hàng trừ tổng nguyên liệu của mọi size/topping trong một transaction
và lưu định lượng vào `OrderIngredient`. Thiếu công thức sẽ bị từ chối, không bỏ qua kiểm tra kho.

Khuyến mãi dùng `discountPercent`, `minOrderAmount`, `startsAt`, `expiresAt`
(có thể null). Migration mới giữ dữ liệu tồn kho ly cũ nhưng code không dùng nó.
Nếu có khuyến mãi `FIXED`, migration dừng để bạn chuyển sang phần trăm đã được
phê duyệt trước, không tự đổi giá trị tiền sang phần trăm.

Kết quả thanh toán và idempotency được lưu trong `Payment`, không còn TTL 24 giờ.
Migration chuyển kết quả cũ từ `IdempotencyRecord` trước khi bỏ bảng;
Các bản ghi không nhất quán sẽ làm migration dừng để kiểm tra, không tự bỏ dữ liệu.
VNPAY lưu khóa `vnpay:<vnp_TxnRef>`; callback lặp không tạo giao dịch hoặc cộng
điểm thêm lần nữa. API mô phỏng dùng header `Idempotency-Key` đã được bỏ.

Khi sửa `backend/prisma/schema.prisma`, tạo migration mới:

```bash
cd backend
npx prisma migrate dev --name <ten_thay_doi>
```

Sau đó **commit thư mục `backend/prisma/migrations/`**. Nếu thiếu migration, máy khác sẽ không có bảng trong DB.

Nếu dùng DB trong Docker để tạo migration, mở tạm cổng DB trong `docker-compose.yml` (xóa sau khi xong):

```yaml
  db:
    ports:
      - "5433:5432"
```

Rồi dùng `localhost:5433` trong `DATABASE_URL` khi chạy lệnh trên máy. Dùng cổng 5433 thay vì 5432 để tránh trùng với PostgreSQL cài sẵn trên máy.



## Xử lý lỗi thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| `failed to connect to the docker API ... dockerDesktopLinuxEngine` | Docker Desktop chưa chạy. Mở Docker Desktop, đợi Engine running. Nếu vẫn lỗi: `wsl --update`, `wsl --shutdown`, mở lại Docker Desktop |
| `P1000: Authentication failed` khi chạy Prisma từ máy | Cổng 5432 bị PostgreSQL cài sẵn chiếm. Dùng cổng 5433 như hướng dẫn ở trên |
| Đổi `POSTGRES_PASSWORD` mà backend báo sai mật khẩu | Postgres chỉ đọc mật khẩu lúc tạo volume. Chạy `docker compose down -v` rồi `up` lại (mất dữ liệu), hoặc dùng `ALTER USER` trong DB |
| Đổi `NEXT_PUBLIC_API_URL` không có tác dụng | Biến này được cố định lúc build: chạy `docker compose up -d --build frontend` |
| Backend liên tục `Restarting` | Xem `docker compose logs backend` để biết lỗi cụ thể |
| Menu trống, F12 báo CORS | Kiểm tra backend có bật CORS cho `http://localhost:3000` |
| Ảnh sản phẩm 404 | Đặt ảnh vào `frontend/public/images/` đúng tên theo `prisma/seed.ts` |
| Cổng 3000/3001 đã được dùng | Chạy `docker compose down` ở bản khác đang chạy, hoặc đổi cổng trong `docker-compose.yml` |

## Quy trình Git

- `main`: nhánh ổn định, được bảo vệ, chỉ merge qua Pull Request có ít nhất 1 approve.
- `develop`: nhánh tích hợp chính.
- Mỗi task một nhánh `feature/task-<số>-<mô-tả-ngắn>`, ví dụ `feature/task-1-init-monorepo`, tạo từ `develop` và mở PR vào `develop`.
- Commit theo Conventional Commits: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`.
- Công việc theo dõi bằng GitHub Issues và Project Board (Backlog / Sprint Backlog / In Progress / In Review / Done).
- Labels đang sử dụng: `documentation`, `frontend`, `backend`, `payment`, `setup`, `ci-cd`, `testing`, `architecture`, `deployment`, `diagram`, `requirements`, `a2-task1` đến `a2-task5`.
- Không commit: `.env`, `.env.local`, `node_modules`, `.next`, `dist`.

## Thành viên nhóm

Danh sách thành viên và người đóng góp được GitHub cập nhật tại trang
[Contributors](https://github.com/FlashVN010/brewlite/graphs/contributors).