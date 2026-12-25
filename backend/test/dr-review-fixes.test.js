/**
 * Developer Review (DR) – Bộ test tái hiện lỗi trước/sau khi sửa (SE_20)
 * Reviewer: Nguyễn Việt Dũng (202416171, SE_15)
 * Base commit (trước sửa): 92f085e
 *
 * Bao gồm 4 nhóm kiểm chứng:
 *  - FIX-1 [L3]: documentService.getDocumentDetail thiếu ghi audit VIEW +
 *                approvalService/directionService vẫn truy vấn & trả metadata tệp khi can_download = 0
 *  - FIX-2 [L3]: taskLifecycleService.getLifecycle cho phép người đã trả việc xem tiếp sau khi giao lại
 *                và lộ symbol/summary của văn bản mật qua evidence_document_id (thiếu fn_visible_documents)
 *  - FIX-3 [L2]: quickAskParser.parseQuestion nhận nhầm "tổng hợp / phối hợp / trường hợp" thành MEETINGS
 *  - FIX-4 [L2]: nd30Checker chấp nhận "Số: 00/..." & ngày 3 chữ số + gợi ý sai "Số: 5 /KH-VHXH";
 *                meetingService.parseLocalDateTime không chặn giây > 59;
 *                draftingService.sendDown không kiểm ngày tồn tại ("2026-02-31")
 */
const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { setPoolProvider } = require("../src/config/db");
const documentService = require("../src/services/documentService");
const approvalService = require("../src/services/approvalService");
const directionService = require("../src/services/directionService");
const taskLifecycleService = require("../src/services/taskLifecycleService");
const draftingService = require("../src/services/draftingService");
const { parseLocalDateTime } = require("../src/services/meetingService");
const { parseQuestion } = require("../src/utils/quickAskParser");
const { checkFormat } = require("../src/utils/nd30Checker");
const { getTemplate, normalizeContent } = require("../src/utils/nd30Templates");

afterEach(() => {
  setPoolProvider(null);
});

describe("DR FIX-1 [L3]: Audit VIEW trên chi tiết văn bản & chặn lộ metadata tệp khi can_download = 0", () => {
  it("documentService.getDocumentDetail phải gọi dbo.sp_write_audit với @action='VIEW'", async () => {
    const executedQueries = [];
    const mockPool = {
      request() {
        const params = {};
        return {
          input(k, _t, v) {
            params[k] = v;
            return this;
          },
          async query(q) {
            const text = q.replace(/\s+/g, " ").trim();
            executedQueries.push({ text, params: { ...params } });
            if (text.includes("fn_has_permission")) {
              return { recordset: [{ allowed: 1 }] };
            }
            if (text.includes("FROM dbo.documents d") && text.includes("fn_visible_documents")) {
              return {
                recordset: [
                  {
                    document_id: 1,
                    direction: "IN",
                    doc_type_id: 1,
                    doc_type_name: "Công văn",
                    document_type_name: "Công văn",
                    summary: "Văn bản kiểm thử",
                    field_id: 2,
                    field_name: "Y tế",
                    status: "PROCESSING",
                    can_download: 0,
                    is_related: 1,
                    row_ver: Buffer.from("0000000000000001", "hex"),
                  },
                ],
              };
            }
            return { recordset: [] };
          },
        };
      },
    };
    setPoolProvider(() => mockPool);

    await documentService.getDocumentDetail({
      userId: 5,
      roleId: 5,
      documentId: 1,
      ipAddress: "127.0.0.1",
    });

    const auditCall = executedQueries.find(
      (q) => q.text.includes("sp_write_audit") && q.text.includes("@action='VIEW'"),
    );
    assert.ok(auditCall, "Phải gọi dbo.sp_write_audit với @action='VIEW' khi xem chi tiết văn bản");
    assert.equal(auditCall.params.user_id, 5);
    assert.equal(auditCall.params.role_id, 5);
    assert.equal(auditCall.params.document_id, 1);
  });

  it("approvalService.getApprovalDetail không được truy vấn hay trả metadata tệp khi can_download = 0", async () => {
    let queriedAttachments = false;
    const mockPool = {
      request() {
        const params = {};
        return {
          input(k, _t, v) {
            params[k] = v;
            return this;
          },
          async query(q) {
            const text = q.replace(/\s+/g, " ").trim();
            if (text.includes("fn_has_permission")) {
              return { recordset: [{ allowed: 1 }] };
            }
            if (text.includes("FROM dbo.system_settings")) {
              return { recordset: [{ setting_value: "2" }] };
            }
            if (text.includes("FROM dbo.approval_requests a") && text.includes("WHERE a.approval_id = @approval_id")) {
              return {
                recordset: [
                  {
                    viewer_user_id: 3,
                    approval_id: 10,
                    document_id: 6,
                    version_id: 1,
                    version_no: 1,
                    step_no: 1,
                    submitted_by: 4,
                    submitter_name: "CV Nội vụ",
                    approver_id: 2,
                    approver_name: "Trưởng phòng",
                    active_delegation_id: 1,
                    status: "PENDING",
                    decided_by: null,
                    created_by: 4,
                    doc_type_id: 1,
                    doc_type_name: "Công văn",
                    summary: "Dự thảo văn bản mật",
                    field_id: 1,
                    field_name: "Nội vụ",
                    urgency: "NORMAL",
                    security_level: "CONFIDENTIAL",
                    doc_status: "PENDING_APPROVAL",
                    due_date: "2026-12-30",
                    working_days_left: 3,
                    is_past_due: 0,
                    visible_doc_id: 6,
                    can_download: 0,
                    eval_today: "2026-12-25",
                    row_ver: Buffer.from("0000000000000001", "hex"),
                  },
                ],
              };
            }
            if (text.includes("FROM dbo.attachments a")) {
              queriedAttachments = true;
              return {
                recordset: [
                  {
                    attachment_id: 99,
                    document_id: 6,
                    original_name: "bi-mat-quy-hoach-can-bo.pdf",
                    mime_type: "application/pdf",
                    file_ext: "pdf",
                    size_bytes: 12345,
                  },
                ],
              };
            }
            return { recordset: [] };
          },
        };
      },
    };
    setPoolProvider(() => mockPool);

    const detail = await approvalService.getApprovalDetail({
      userId: 3,
      roleId: 3,
      approvalId: 10,
      today: "2026-12-25",
    });

    assert.equal(queriedAttachments, false, "Không được truy vấn dbo.attachments khi can_download = 0");
    assert.deepEqual(detail.attachments, [], "Phải trả về attachments: [] khi can_download = 0");
  });

  it("directionService.getDirectionDetail không được truy vấn hay trả metadata tệp khi can_download = 0", async () => {
    let queriedAttachments = false;
    const mockPool = {
      request() {
        const params = {};
        return {
          input(k, _t, v) {
            params[k] = v;
            return this;
          },
          async query(q) {
            const text = q.replace(/\s+/g, " ").trim();
            if (text.includes("fn_has_permission")) {
              return { recordset: [{ allowed: 1 }] };
            }
            if (text.includes("FROM dbo.system_settings")) {
              return { recordset: [{ setting_value: "2" }] };
            }
            if (text.includes("FROM dbo.document_handlings h") && text.includes("WHERE h.handling_id = @handling_id")) {
              return {
                recordset: [
                  {
                    handling_id: 20,
                    document_id: 6,
                    handling_type: "DIRECTION",
                    handling_status: "PENDING",
                    to_user_id: 3,
                    from_user_id: 2,
                    direction: "IN",
                    doc_type_id: 1,
                    doc_type_name: "Công văn",
                    summary: "Văn bản mật cần chỉ đạo",
                    field_id: 2,
                    field_name: "Y tế",
                    urgency: "NORMAL",
                    security_level: "CONFIDENTIAL",
                    doc_status: "WAIT_DIRECTION",
                    due_date: "2026-12-30",
                    working_days_left: 3,
                    is_past_due: 0,
                    visible_doc_id: 6,
                    ptp_owns_field: 1,
                    can_download: 0,
                    eval_today: "2026-12-25",
                    row_ver: Buffer.from("0000000000000001", "hex"),
                  },
                ],
              };
            }
            if (text.includes("FROM dbo.attachments a")) {
              queriedAttachments = true;
              return {
                recordset: [
                  {
                    attachment_id: 88,
                    document_id: 6,
                    original_name: "tai-lieu-mat-noi-bo.pdf",
                    mime_type: "application/pdf",
                    file_ext: "pdf",
                    size_bytes: 54321,
                  },
                ],
              };
            }
            return { recordset: [] };
          },
        };
      },
    };
    setPoolProvider(() => mockPool);

    const detail = await directionService.getDirectionDetail({
      userId: 3,
      roleId: 3,
      roleCode: "PTP",
      handlingId: 20,
      today: "2026-12-25",
    });

    assert.equal(queriedAttachments, false, "Không được truy vấn dbo.attachments khi can_download = 0");
    assert.deepEqual(detail.attachments, [], "Phải trả về attachments: [] khi can_download = 0");
  });
});

describe("DR FIX-2 [L3]: Chặn vượt quyền returned_by & lộ văn bản mật trong taskLifecycleService.getLifecycle", () => {
  it("getLifecycle chỉ cho returned_by xem khi status = 'RETURNED' và lọc evidence_document_id qua fn_visible_documents", async () => {
    let capturedSql = "";
    const mockPool = {
      request() {
        return {
          input() {
            return this;
          },
          async query(q) {
            capturedSql = q.replace(/\s+/g, " ").trim();
            return {
              recordsets: [
                [
                  {
                    task_id: 10,
                    status: "SUBMITTED",
                    assignee_id: 4,
                    assigned_by: 2,
                    due_date: "2026-12-30",
                    is_overdue: false,
                    can_assign: false,
                    review_required: 1,
                  },
                ],
                [
                  {
                    result_id: 1,
                    submitted_by: 4,
                    submitted_by_name: "CV Nội vụ",
                    result_note: "Đã hoàn thành",
                    evidence_note: null,
                    evidence_document_id: null,
                    evidence_document_symbol: null,
                    evidence_document_summary: null,
                    decision: "PENDING",
                  },
                ],
                [],
                [],
              ],
            };
          },
        };
      },
    };
    setPoolProvider(() => mockPool);

    await taskLifecycleService.getLifecycle({ userId: 3, roleId: 3, taskId: 10 });

    assert.match(
      capturedSql,
      /returned_by\s*=\s*@user_id\s+AND\s+status\s*=\s*'RETURNED'/i,
      "Điều kiện returned_by phải bị giới hạn với AND status = 'RETURNED' để tránh xem trộm sau khi giao lại",
    );
    assert.match(
      capturedSql,
      /LEFT\s+JOIN\s+dbo\.fn_visible_documents\(@user_id,\s*@role_id\)/i,
      "Truy vấn task_results phải JOIN dbo.fn_visible_documents(@user_id, @role_id) để không lộ metadata văn bản mật",
    );
  });
});

describe("DR FIX-3 [L2]: quickAskParser không nhận nhầm từ ghép chứa 'hợp' thành MEETINGS", () => {
  it("nhận đúng ý định với 'tổng hợp', 'phối hợp', 'trường hợp', 'kết hợp'", () => {
    assert.equal(parseQuestion("Tổng hợp việc quá hạn?").intent, "OVERDUE_TASKS");
    assert.equal(parseQuestion("Tổng hợp tiến độ các lĩnh vực?").intent, "FIELD_PROGRESS");
    assert.equal(parseQuestion("Hồ sơ nào chờ tôi phối hợp xử lý?").intent, "WAITING_DOCS");
    assert.equal(parseQuestion("Trường hợp nào sắp đến hạn?").intent, "DUE_SOON_TASKS");
  });

  it("vẫn giữ nguyên nhận diện đúng các câu hỏi về lịch họp", () => {
    assert.equal(parseQuestion("Lịch họp tuần này?").intent, "MEETINGS");
    assert.equal(parseQuestion("Cuộc họp sắp tới có gì?").intent, "MEETINGS");
    assert.equal(parseQuestion("Họp giao ban lúc mấy giờ?").intent, "MEETINGS");
  });
});

describe("DR FIX-4 [L2]: Sửa lỗi kiểm tra dữ liệu đầu vào ở nd30Checker, meetingService và draftingService", () => {
  function validKh(overrides = {}) {
    return normalizeContent("KH", {
      ...getTemplate("KH").defaults,
      co_quan_chu_quan: "ỦY BAN NHÂN DÂN XÃ AN HÒA",
      so_ky_hieu: "Số: 05/KH-VHXH",
      dia_danh_ngay: "An Hòa, ngày 05 tháng 01 năm 2027",
      trich_yeu: "Tổ chức Ngày hội Đại đoàn kết toàn dân tộc năm 2027",
      noi_dung: "I. MỤC ĐÍCH, YÊU CẦU\nTổ chức chu đáo, tiết kiệm.",
      nguoi_ky: "Trần Thị Bình",
      noi_nhan: ["- Ủy ban nhân dân xã;", "- Lưu: VT, VHXH."],
      ...overrides,
    });
  }

  it("nd30Checker chặn Số: 0/KH-VHXH và Số: 00/KH-VHXH", () => {
    const r0 = checkFormat("KH", validKh({ so_ky_hieu: "Số: 0/KH-VHXH" }));
    const r00 = checkFormat("KH", validKh({ so_ky_hieu: "Số: 00/KH-VHXH" }));
    assert.equal(r0.summary.passed, false);
    assert.equal(r00.summary.passed, false);
  });

  it("nd30Checker gợi ý đúng 'Số: 05/KH-VHXH' khi có khoảng trắng trước dấu '/'", () => {
    const r = checkFormat("KH", validKh({ so_ky_hieu: "Số: 5 /KH-VHXH" }));
    const item = r.issues.find((i) => i.code === "SO_THEM_SO_0");
    assert.ok(item);
    assert.equal(item.suggestion, "Số: 05/KH-VHXH");
  });

  it("nd30Checker chặn ngày/tháng thừa số 0 kiểu 3 chữ số (ngày 005 tháng 001)", () => {
    const r = checkFormat("KH", validKh({ dia_danh_ngay: "An Hòa, ngày 005 tháng 001 năm 2027" }));
    assert.equal(r.summary.passed, false);
  });

  it("meetingService.parseLocalDateTime chặn giây > 59 thay vì tự cộng phút", () => {
    assert.throws(
      () => parseLocalDateTime("2026-12-15T08:30:99", "Thời gian bắt đầu"),
      (e) => e.status === 400,
    );
  });

  it("draftingService.sendDown chặn ngày không tồn tại ('2026-02-31') bằng 400 trước khi gọi CSDL", async () => {
    await assert.rejects(
      draftingService.sendDown({
        userId: 2,
        roleId: 2,
        documentId: 1,
        toUserIds: [5],
        purpose: "HANDLE",
        dueDate: "2026-02-31",
      }),
      (e) => e.status === 400,
    );
  });
});
