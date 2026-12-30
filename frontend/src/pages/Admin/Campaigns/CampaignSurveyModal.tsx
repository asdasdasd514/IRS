import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import {
  X,
  QrCode,
  Settings,
  ClipboardList,
  Download,
  ExternalLink,
  Plus,
  Trash2,
  RotateCcw,
  Save,
  Check,
  FileSpreadsheet,
  RefreshCw,
  Info,
  Copy,
  ChevronUp,
  ChevronDown,
  Layers,
  CheckSquare,
  CircleDot,
  Link2,
  Upload,
  Search,
  CheckCircle2,
  Folder,
  FileText,
  ChevronRight,
  ArrowLeft,
} from 'lucide-react';
import { surveyApi, tripApi, googleFormsApi } from '../../../services/api';
import { exportSurveysToExcel, buildSurveyExportPayload } from '../../../utils/surveyExcelExporter';
import { useGoogleConnected, exportAndOpenGoogleSheet } from '../../../utils/googleSheetsExport';
import { SurveyQuestion, SurveyQuestionType } from '../../../types';
import { Portal } from '../../../components/common/Portal';
import { MobileAccordionList } from '../../../components/MobileAccordionList/MobileAccordionList';
import { useAppStore } from '../../../store/useAppStore';

interface CampaignSurveyModalProps {
  campaign: any;
  isOpen?: boolean;
  onClose: () => void;
}

const DEFAULT_MAJORS_LIST = [
  'Công nghệ thông tin',
  'Trí tuệ nhân tạo (AI)',
  'An toàn thông tin',
  'Truyền thông đa phương tiện',
  'Quản trị kinh doanh',
  'Marketing',
  'Thương mại điện tử',
  'Logistics và Quản lý chuỗi cung ứng',
  'Kế toán',
  'Tài chính - Ngân hàng',
  'Luật kinh tế',
  'Dược học',
  'Ngôn ngữ Anh',
  'Ngôn ngữ Trung Quốc',
  'Đông phương học (Nhật Bản học / Hàn Quốc học)',
  'Công nghệ kỹ thuật ô tô',
];

export function CampaignSurveyModal({
  campaign,
  isOpen = true,
  onClose,
}: CampaignSurveyModalProps) {
  const navigate = useNavigate();
  const googleConnected = useGoogleConnected();
  const [exportingSheet, setExportingSheet] = useState(false);
  const [activeTab, setActiveTab] = useState<'config' | 'qr' | 'responses'>('qr');
  const campaignId = campaign?.campaign_id || campaign?.id || campaign?._id;
  const scopedTripId =
    campaign?.trip_id ||
    (campaign?.campaign_id ? campaign?.id || campaign?._id : undefined) ||
    campaign?.deployed_trip_id;

  // Điểm trường danh sách
  const [schoolList, setSchoolList] = useState<any[]>([]);
  const [selectedSchoolId, setSelectedSchoolId] = useState<string>('');
  const qrCanvasRef = useRef<HTMLDivElement>(null);

  // Scope: 'default' = form chung của chiến dịch, hoặc waypoint_id / school_id
  const [selectedScope, setSelectedScope] = useState<string>('default');
  const [isCustomScope, setIsCustomScope] = useState<boolean>(false);
  const [schoolCustomMap, setSchoolCustomMap] = useState<Record<string, boolean>>({});

  // Config State
  const [configLoading, setConfigLoading] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [formTitle, setFormTitle] = useState('Khảo Sát Nguyện Vọng Tuyển Sinh 2026');
  const [formDescription, setFormDescription] = useState(
    'Chỉ 30 giây điền thông tin để nhận ngay bí kíp săn học bổng, điểm chuẩn mới nhất và tư vấn chọn đúng ngành yêu thích cùng Đại học Lạc Hồng nhé!'
  );
  const [questions, setQuestions] = useState<SurveyQuestion[]>([]);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [surveyMode, setSurveyMode] = useState<'internal' | 'google_form'>('internal');
  const [externalGoogleFormUrl, setExternalGoogleFormUrl] = useState('');

  // Google OAuth & Drive Picker State
  const [googleFormId, setGoogleFormId] = useState('');
  const [googleFormName, setGoogleFormName] = useState('');
  const [includeHistorical, setIncludeHistorical] = useState(false);
  const [googleStatus, setGoogleStatus] = useState<{
    configured: boolean;
    connected: boolean;
    google_email?: string | null;
  }>({ configured: false, connected: false, google_email: null });
  const [googleStatusLoading, setGoogleStatusLoading] = useState(false);
  const [driveForms, setDriveForms] = useState<Array<{
    id?: string;
    form_id: string;
    name: string;
    mime_type?: string;
    is_folder?: boolean;
    web_view_link: string;
    modified_time: string;
  }>>([]);
  const [driveBreadcrumbs, setDriveBreadcrumbs] = useState<Array<{ id: string; name: string }>>([
    { id: 'root', name: 'Drive của tôi' },
  ]);
  const driveFolderCacheRef = useRef<Record<string, any[]>>({});
  const drivePrefetchingRef = useRef<Set<string>>(new Set());
  const [driveSearch, setDriveSearch] = useState('');
  const [loadingDriveForms, setLoadingDriveForms] = useState(false);
  const [selectingFormId, setSelectingFormId] = useState<string | null>(null);
  const [syncingGoogle, setSyncingGoogle] = useState(false);

  // Tab 3: Responses state & Detail modal & CSV Import
  const [responsesLoading, setResponsesLoading] = useState(false);
  const [responses, setResponses] = useState<any[]>([]);
  const [selectedResponseForDetail, setSelectedResponseForDetail] = useState<any | null>(null);
  const [importingCsv, setImportingCsv] = useState(false);
  const [importSchoolId, setImportSchoolId] = useState<string>('');
  const importFileRef = useRef<HTMLInputElement>(null);

  // 1. Load Destinations & Waypoints
  useEffect(() => {
    if (!isOpen || !campaign) return;

    let schools: any[] = [];
    if (Array.isArray(campaign.destinations) && campaign.destinations.length > 0) {
      schools = campaign.destinations.map((d: any, idx: number) => ({
        id: d.id || d.school_id || `dest_${idx}`,
        waypoint_id: d.id || d.school_id,
        name: d.name || 'Điểm trường',
        address: d.address || '',
        has_custom: !!d.custom_survey_config,
      }));
    }

    const tripId = scopedTripId;
    if (tripId) {
      tripApi
        .getTrip(tripId)
        .then((tripRes) => {
          if (tripRes && Array.isArray(tripRes.waypoints) && tripRes.waypoints.length > 0) {
            const wpSchools = tripRes.waypoints
              .filter((w: any) => w.type !== 'REST_STOP')
              .map((w: any) => ({
                id: w.school_id || w.id,
                waypoint_id: w.id,
                name: w.name || 'Điểm trường',
                address: w.address || '',
                has_custom: !!w.custom_survey_config,
              }));
            if (wpSchools.length > 0) {
              setSchoolList(wpSchools);
              setSelectedSchoolId(wpSchools[0].waypoint_id);
              const customMap: Record<string, boolean> = {};
              wpSchools.forEach((s) => {
                if (s.has_custom) customMap[s.waypoint_id] = true;
              });
              setSchoolCustomMap(customMap);
              return;
            }
          }
        })
        .catch(() => {});
    }

    setSchoolList(schools);
    if (schools.length > 0) {
      setSelectedSchoolId(schools[0].waypoint_id || schools[0].id);
      const customMap: Record<string, boolean> = {};
      schools.forEach((s) => {
        if (s.has_custom) customMap[s.waypoint_id || s.id] = true;
      });
      setSchoolCustomMap(customMap);
    }
  }, [isOpen, campaign]);

  // 2. Load Survey Config when scope changes or modal opens
  const loadConfigForScope = async (scope: string) => {
    if (!campaignId) return;
    try {
      setConfigLoading(true);
      const schoolIdParam = scope === 'default' ? undefined : scope;
      const res = await surveyApi.getCampaignSurveyConfig(campaignId, schoolIdParam);

      if (res && res.survey_config) {
        const cfg = res.survey_config;
        setFormTitle(cfg.title || 'Khảo Sát Nguyện Vọng Tuyển Sinh 2026');
        setFormDescription(
          cfg.description !== undefined
            ? cfg.description
            : 'Chỉ 30 giây điền thông tin để nhận ngay bí kíp săn học bổng, điểm chuẩn mới nhất và tư vấn chọn đúng ngành yêu thích cùng Đại học Lạc Hồng nhé!'
        );
        setSurveyMode(cfg.mode === 'google_form' ? 'google_form' : 'internal');
        setExternalGoogleFormUrl(cfg.external_google_form_url || '');
        setGoogleFormId(cfg.google_form_id || '');
        setGoogleFormName(cfg.google_form_name || '');
        setIncludeHistorical(!!cfg.include_historical_responses);
        setIsCustomScope(!!cfg.is_custom);

        if (Array.isArray(cfg.questions) && cfg.questions.length > 0) {
          setQuestions(cfg.questions);
        } else {
          // Fallback tạo bộ câu hỏi mặc định
          setQuestions([
            {
              id: 'student_name',
              type: 'text',
              title: 'Họ và tên học sinh',
              placeholder: 'Nhập họ và tên đầy đủ của bạn',
              required: true,
              options: [],
            },
            {
              id: 'phone',
              type: 'text',
              title: 'Số điện thoại liên hệ',
              placeholder: 'Nhập số điện thoại',
              required: true,
              options: [],
            },
            {
              id: 'grade',
              type: 'text',
              title: 'Lớp hiện tại',
              placeholder: 'Nhập lớp của bạn',
              required: false,
              options: [],
            },
            {
              id: 'majors',
              type: 'checkbox',
              title: 'Ngành học bạn quan tâm',
              required: false,
              is_core: false,
              options: DEFAULT_MAJORS_LIST,
            },
            {
              id: 'notes',
              type: 'textarea',
              title: 'Ghi chú & Nguyện vọng khác',
              placeholder: 'Để lại câu hỏi hoặc thắc mắc cần tư vấn thêm...',
              required: false,
              is_core: false,
              options: [],
            },
          ]);
        }
      }
    } catch (err) {
      console.error('Failed to load survey config:', err);
    } finally {
      setConfigLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && campaignId && (activeTab === 'config' || activeTab === 'responses')) {
      loadConfigForScope(selectedScope);
    }
  }, [isOpen, campaignId, selectedScope, activeTab]);

  // Load responses when modal opens or switching to Responses tab (scoped to this trip if available)
  const loadResponses = async (silent = false) => {
    if (!campaignId) return;
    try {
      if (!silent) setResponsesLoading(true);
      const res = await surveyApi.getCampaignSurveyResponses(campaignId, scopedTripId);
      if (res && res.responses) {
        setResponses(res.responses);
      }
    } catch (err) {
      console.error('Failed to load survey responses:', err);
    } finally {
      if (!silent) setResponsesLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && campaignId) {
      loadResponses(false);
      const timer = setInterval(() => {
        loadResponses(true);
      }, 8000);
      return () => clearInterval(timer);
    }
  }, [isOpen, campaignId, scopedTripId]);

  // Scope switcher
  const handleScopeChange = (newScope: string) => {
    setSelectedScope(newScope);
  };

  // Revert custom school config back to campaign default
  const handleRevertSchoolConfig = async () => {
    if (selectedScope === 'default') return;
    const ok = window.confirm(
      'Bạn có chắc chắn muốn xóa form riêng của điểm trường này và khôi phục về sử dụng Form chung của chiến dịch?'
    );
    if (!ok) return;

    try {
      setConfigSaving(true);
      await surveyApi.revertSchoolSurveyConfig(campaignId, selectedScope);
      setSchoolCustomMap((prev) => ({ ...prev, [selectedScope]: false }));
      setIsCustomScope(false);
      await loadConfigForScope(selectedScope);
      alert('Đã khôi phục về Form chung của chiến dịch!');
    } catch (err) {
      console.error('Failed to revert school survey config:', err);
      alert('Không thể khôi phục cấu hình. Vui lòng thử lại.');
    } finally {
      setConfigSaving(false);
    }
  };

  // Google OAuth Status & Drive Folder Explorer Loaders (với RAM Cache + Hover Prefetch tức thì)
  const currentDriveFolderId = driveBreadcrumbs[driveBreadcrumbs.length - 1]?.id || 'root';

  const loadDriveForms = async (
    searchText: string = '',
    folderId: string = currentDriveFolderId,
    forceRefresh: boolean = false
  ) => {
    const cacheKey = `${folderId}|${searchText.trim().toLowerCase()}`;
    if (!forceRefresh && driveFolderCacheRef.current[cacheKey]) {
      setDriveForms(driveFolderCacheRef.current[cacheKey]);
      return;
    }

    try {
      setLoadingDriveForms(true);
      const res = await googleFormsApi.listForms(searchText, folderId, forceRefresh);
      if (res?.forms) {
        driveFolderCacheRef.current[cacheKey] = res.forms;
        setDriveForms(res.forms);
      }
    } catch (err: any) {
      console.error('Failed to list Google Drive items:', err);
    } finally {
      setLoadingDriveForms(false);
    }
  };

  // Prefetch ngầm khi rê chuột lên thư mục -> lúc bấm mở sẽ hiện 0ms như trên máy tính
  const handlePrefetchDriveFolder = (folderId: string) => {
    const cacheKey = `${folderId}|`;
    if (driveFolderCacheRef.current[cacheKey] || drivePrefetchingRef.current.has(cacheKey)) {
      return;
    }
    drivePrefetchingRef.current.add(cacheKey);
    googleFormsApi
      .listForms('', folderId, false)
      .then((res) => {
        if (res?.forms) {
          driveFolderCacheRef.current[cacheKey] = res.forms;
        }
      })
      .catch(() => {})
      .finally(() => {
        drivePrefetchingRef.current.delete(cacheKey);
      });
  };

  const handleOpenDriveFolder = (folder: { form_id: string; name: string }) => {
    const nextCrumbs = [...driveBreadcrumbs, { id: folder.form_id, name: folder.name }];
    setDriveBreadcrumbs(nextCrumbs);
    setDriveSearch('');
    loadDriveForms('', folder.form_id);
  };

  const handleNavigateBreadcrumb = (index: number) => {
    const nextCrumbs = driveBreadcrumbs.slice(0, index + 1);
    const targetId = nextCrumbs[nextCrumbs.length - 1]?.id || 'root';
    setDriveBreadcrumbs(nextCrumbs);
    setDriveSearch('');
    loadDriveForms('', targetId);
  };

  const loadGoogleStatus = async () => {
    try {
      setGoogleStatusLoading(true);
      const st = await googleFormsApi.getStatus();
      setGoogleStatus({
        configured: !!st.configured,
        connected: !!st.connected,
        google_email: st.google_email || null,
      });
      if (st.connected) {
        await loadDriveForms(driveSearch, currentDriveFolderId);
      } else {
        setDriveForms([]);
      }
    } catch (err) {
      console.error('Failed to check Google OAuth status:', err);
    } finally {
      setGoogleStatusLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && activeTab === 'config' && surveyMode === 'google_form') {
      loadGoogleStatus();
    }
  }, [isOpen, activeTab, surveyMode]);

  const handleGoToSettingsForGoogle = () => {
    onClose();
    navigate('/admin/settings');
  };

  const handlePickDriveForm = async (form: { form_id: string; name: string; web_view_link: string }) => {
    try {
      setSelectingFormId(form.form_id);
      const res = await googleFormsApi.getFormDetails(form.form_id);
      const responderUri = res?.form?.responder_uri || form.web_view_link;
      setGoogleFormId(form.form_id);
      setGoogleFormName(res?.form?.title || form.name);
      setExternalGoogleFormUrl(responderUri);
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Không thể đọc thông tin biểu mẫu này từ Google.');
    } finally {
      setSelectingFormId(null);
    }
  };

  const handleSyncGoogleNow = async () => {
    if (!campaignId) return;
    try {
      setSyncingGoogle(true);
      const res = await googleFormsApi.syncCampaign(campaignId);
      alert(res.message || `Đã đồng bộ ${res.imported} phiếu mới từ Google Form.`);
      await loadResponses();
    } catch (err: any) {
      alert(err?.response?.data?.detail || 'Không thể đồng bộ từ Google Form. Vui lòng kiểm tra kết nối Google.');
    } finally {
      setSyncingGoogle(false);
    }
  };

  // Save config handler
  const handleSaveConfig = async () => {
    if (!campaignId) return;

    if (surveyMode === 'google_form') {
      const urlTrimmed = externalGoogleFormUrl.trim();
      if (!urlTrimmed.startsWith('http://') && !urlTrimmed.startsWith('https://')) {
        alert('Vui lòng chọn một Google Form từ Drive hoặc nhập đường dẫn Google Form hợp lệ (bắt đầu bằng https://).');
        return;
      }
    } else if (questions.length === 0) {
      alert('Biểu mẫu phải có ít nhất 1 câu hỏi!');
      return;
    }

    try {
      setConfigSaving(true);
      const payload = {
        title: formTitle.trim() || 'Khảo Sát Nguyện Vọng Tuyển Sinh 2026',
        description: formDescription.trim(),
        mode: surveyMode,
        external_google_form_url: surveyMode === 'google_form' ? externalGoogleFormUrl.trim() : null,
        google_form_id: surveyMode === 'google_form' ? googleFormId.trim() || null : null,
        google_form_name: surveyMode === 'google_form' ? googleFormName.trim() || null : null,
        include_historical_responses: surveyMode === 'google_form' ? includeHistorical : false,
        questions: questions.map((q) => ({
          ...q,
          title: q.title.trim() || 'Câu hỏi chưa đặt tên',
          options: Array.isArray(q.options)
            ? q.options.map((o) => o.trim()).filter(Boolean)
            : [],
        })),
      };

      const schoolIdParam = selectedScope === 'default' ? undefined : selectedScope;
      await surveyApi.updateCampaignSurveyConfig(campaignId, payload, schoolIdParam);

      if (selectedScope !== 'default') {
        setIsCustomScope(true);
        setSchoolCustomMap((prev) => ({ ...prev, [selectedScope]: true }));
      }

      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
    } catch (err: any) {
      console.error('Failed to save survey config:', err);
      alert(err?.response?.data?.detail || 'Không thể lưu cấu hình. Vui lòng kiểm tra lại.');
    } finally {
      setConfigSaving(false);
    }
  };

  const handleImportCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !campaignId) return;

    const targetWpId = importSchoolId || selectedSchoolId || schoolList[0]?.waypoint_id || schoolList[0]?.id;
    if (!targetWpId) {
      alert('Chiến dịch chưa có điểm trường nào để gắn phiếu khảo sát.');
      return;
    }

    try {
      setImportingCsv(true);
      const res = await surveyApi.importCampaignSurveys(campaignId, targetWpId, file);
      alert(res.message || `Đã import ${res.imported} phiếu khảo sát.`);
      await loadResponses();
    } catch (err: any) {
      console.error('Failed to import CSV:', err);
      alert(err?.response?.data?.detail || 'Không thể import file khảo sát. Vui lòng kiểm tra định dạng CSV/Excel.');
    } finally {
      setImportingCsv(false);
    }
  };

  // Question editing helpers
  const handleAddQuestion = (type: SurveyQuestionType = 'text') => {
    const newId = `q_${Date.now()}`;
    const newQ: SurveyQuestion = {
      id: newId,
      type,
      title: 'Câu hỏi mới',
      description: '',
      required: false,
      options: ['radio', 'checkbox', 'dropdown'].includes(type) ? ['Tùy chọn 1', 'Tùy chọn 2'] : [],
      placeholder: '',
      is_core: false,
    };
    setQuestions([...questions, newQ]);
    setActiveQuestionId(newId);
  };

  const handleDuplicateQuestion = (index: number) => {
    const orig = questions[index];
    const newId = `q_${Date.now()}`;
    const copyQ: SurveyQuestion = {
      ...orig,
      id: newId,
      title: `${orig.title} (Bản sao)`,
      is_core: false,
      options: orig.options ? [...orig.options] : [],
    };
    const nextQuestions = [...questions];
    nextQuestions.splice(index + 1, 0, copyQ);
    setQuestions(nextQuestions);
    setActiveQuestionId(newId);
  };

  const handleDeleteQuestion = (index: number) => {
    const q = questions[index];
    setQuestions(questions.filter((_, i) => i !== index));
    if (activeQuestionId === q?.id) {
      setActiveQuestionId(null);
    }
  };

  const handleMoveQuestion = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= questions.length) return;
    const nextQuestions = [...questions];
    const [moved] = nextQuestions.splice(index, 1);
    nextQuestions.splice(targetIdx, 0, moved);
    setQuestions(nextQuestions);
  };

  const handleUpdateQuestion = (index: number, field: keyof SurveyQuestion, value: any) => {
    const nextQuestions = [...questions];
    const currentQ = { ...nextQuestions[index], [field]: value };

    // Nếu đổi sang loại trắc nghiệm mà chưa có options thì gán mặc định
    if (field === 'type' && ['radio', 'checkbox', 'dropdown'].includes(value)) {
      if (!currentQ.options || currentQ.options.length === 0) {
        currentQ.options = ['Tùy chọn 1', 'Tùy chọn 2'];
      }
    }
    nextQuestions[index] = currentQ;
    setQuestions(nextQuestions);
  };

  const handleAddOption = (qIndex: number) => {
    const nextQuestions = [...questions];
    const currentQ = nextQuestions[qIndex];
    const currentOptions = currentQ.options ? [...currentQ.options] : [];
    currentOptions.push(`Tùy chọn ${currentOptions.length + 1}`);
    currentQ.options = currentOptions;
    setQuestions(nextQuestions);
  };

  const handleUpdateOption = (qIndex: number, optIndex: number, val: string) => {
    const nextQuestions = [...questions];
    const currentQ = nextQuestions[qIndex];
    if (currentQ.options) {
      currentQ.options[optIndex] = val;
      setQuestions(nextQuestions);
    }
  };

  const handleDeleteOption = (qIndex: number, optIndex: number) => {
    const nextQuestions = [...questions];
    const currentQ = nextQuestions[qIndex];
    if (currentQ.options && currentQ.options.length > 1) {
      currentQ.options.splice(optIndex, 1);
      setQuestions(nextQuestions);
    } else {
      alert('Câu hỏi trắc nghiệm phải có ít nhất 1 tùy chọn.');
    }
  };

  // QR URL calculation
  const currentTripId = scopedTripId || campaignId || 'default';
  const currentUser = useAppStore((state) => state.user);
  const currentWaypointId =
    selectedSchoolId || schoolList[0]?.waypoint_id || schoolList[0]?.id || 'school';
  const baseSurveyUrl = `${window.location.origin}/survey/${currentTripId}/${currentWaypointId}`;
  const surveyUrl = currentUser?.id
    ? `${baseSurveyUrl}?staff_id=${encodeURIComponent(String(currentUser.id))}`
    : baseSurveyUrl;

  const selectedSchoolObj =
    schoolList.find((s) => s.waypoint_id === selectedSchoolId || s.id === selectedSchoolId) ||
    schoolList[0];

  const handleDownloadQr = () => {
    const canvas = qrCanvasRef.current?.querySelector('canvas');
    if (!canvas) {
      alert('Không tìm thấy hình ảnh mã QR!');
      return;
    }
    const pngUrl = canvas.toDataURL('image/png');
    const downloadLink = document.createElement('a');
    const safeSchoolName = (selectedSchoolObj?.name || 'Truong')
      .replace(/[^a-zA-Z0-9_\u00C0-\u1EF9-]/g, '_')
      .slice(0, 30);
    downloadLink.href = pngUrl;
    downloadLink.download = `QR_KhaoSat_${safeSchoolName}.png`;
    document.body.appendChild(downloadLink);
    downloadLink.click();
    document.body.removeChild(downloadLink);
  };

  const selectedScopeSchoolObj = schoolList.find(
    (s) => (s.waypoint_id || s.id) === selectedScope
  );

  if (!isOpen || !campaign) return null;

  return (
    <Portal>
      <div className="fixed inset-0 z-[9999] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
        <div className="bg-slate-50 rounded-lg shadow-2xl max-w-5xl w-full flex flex-col max-h-[94vh] overflow-hidden border border-slate-300 animate-in fade-in zoom-in-95 duration-150">
        {/* Top Header */}
        <div className="px-5 py-3.5 bg-white border-b border-slate-200/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0f3b7d] border border-blue-100 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                Khảo Sát & Mã QR Tuyển Sinh
              </h2>
              <p className="text-xs text-slate-500 line-clamp-1 mt-0.5">
                {campaign.trip_code ? `Chuyến đi: ${campaign.trip_code} • ` : ''}
                <strong className="text-slate-700">{campaign.name}</strong>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs Bar */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-2 sm:px-5 shrink-0 text-[11px] sm:text-sm font-bold">
          <div className="grid grid-cols-3 sm:flex sm:items-center sm:gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setActiveTab('qr')}
              className={`py-2.5 sm:py-3 px-1.5 sm:px-4 border-b-2 flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 transition cursor-pointer ${
                activeTab === 'qr'
                  ? 'border-[#0f3b7d] text-[#0f3b7d] bg-blue-50/40'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <QrCode className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="sm:hidden">Mã QR</span>
              <span className="hidden sm:inline">Mã QR Khảo Sát</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('config')}
              className={`py-2.5 sm:py-3 px-1.5 sm:px-4 border-b-2 flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 transition cursor-pointer ${
                activeTab === 'config'
                  ? 'border-[#0f3b7d] text-[#0f3b7d] bg-blue-50/40'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Settings className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="sm:hidden">Biểu mẫu</span>
              <span className="hidden sm:inline">Biểu Mẫu Khảo Sát</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('responses')}
              className={`py-2.5 sm:py-3 px-1.5 sm:px-4 border-b-2 flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 transition cursor-pointer ${
                activeTab === 'responses'
                  ? 'border-[#0f3b7d] text-[#0f3b7d] bg-blue-50/40'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="sm:hidden">Phiếu nộp</span>
              <span className="hidden sm:inline">Phiếu Đã Nộp</span>
              {responses.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-blue-100 text-[#0f3b7d] text-[10px] font-extrabold">
                  {responses.length}
                </span>
              )}
            </button>
          </div>

          <div className="text-[11px] text-slate-400 hidden sm:block">
            Tự động đồng bộ với điện thoại học sinh
          </div>
        </div>

        {/* Modal Body Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100/70">
          {/* ============================================================ */}
          {/* TAB 1: MÃ QR KHẢO SÁT                                         */}
          {/* ============================================================ */}
          {activeTab === 'qr' && (
            <div className="space-y-5 max-w-2xl mx-auto">
              {/* Chọn điểm trường */}
              <div className="bg-white p-4 rounded-[6px] border border-slate-200 shadow-2xs space-y-2">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Chọn Điểm Trường Để Xuất Mã QR
                </label>
                {schoolList.length > 0 ? (
                  <select
                    value={selectedSchoolId}
                    onChange={(e) => setSelectedSchoolId(e.target.value)}
                    className="w-full py-2.5 px-3 rounded-[5px] border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:border-[#0f3b7d] cursor-pointer"
                  >
                    {schoolList.map((s, idx) => (
                      <option key={s.waypoint_id || s.id || idx} value={s.waypoint_id || s.id}>
                        {idx + 1}. {s.name} {s.address ? `(${s.address})` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-xs text-amber-700 bg-amber-50 p-2.5 rounded-[5px] border border-amber-200 flex items-center gap-2">
                    <Info className="w-4 h-4 shrink-0" />
                    <span>
                      Chiến dịch chưa có điểm trường nào được gắn. Bạn vẫn có thể quét mã QR mẫu này để thử nghiệm.
                    </span>
                  </div>
                )}
              </div>

              {/* Khung hiển thị Mã QR */}
              <div className="bg-white rounded-[6px] border border-slate-200 p-4 sm:p-8 flex flex-col items-center justify-center text-center shadow-xs">
                <div
                  ref={qrCanvasRef}
                  className="bg-white p-3 sm:p-5 rounded-[6px] border border-slate-300 shadow-sm inline-block max-w-full [&_canvas]:!w-[210px] [&_canvas]:!h-[210px] sm:[&_canvas]:!w-[280px] sm:[&_canvas]:!h-[280px]"
                >
                  <QRCodeCanvas value={surveyUrl} size={300} level="H" includeMargin={true} />
                </div>

                {/* Đường dẫn & Nút xem thử */}
                <div className="mt-4 flex items-center gap-2 text-xs text-slate-500 w-full max-w-md min-w-0">
                  <span className="flex-1 min-w-0 font-mono bg-slate-50 px-2.5 py-1.5 rounded-[5px] truncate text-[11px] border border-slate-200">
                    {surveyUrl}
                  </span>
                  <a
                    href={surveyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1.5 rounded-[5px] hover:bg-blue-50 text-[#0f3b7d] transition shrink-0"
                    title="Mở thử link khảo sát"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                </div>

                {/* NÚT TẢI XUỐNG DUY NHẤT */}
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    className="px-6 py-2.5 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-md hover:shadow-lg transition cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Tải xuống mã QR (PNG)</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ============================================================ */}
          {/* TAB 2: CẤU HÌNH BIỂU MẪU (GOOGLE FORMS EDITOR)               */}
          {/* ============================================================ */}
          {activeTab === 'config' && (
            <div className="space-y-4 max-w-3xl mx-auto">
              {/* PHẠM VI ÁP DỤNG (SCOPE SWITCHER) */}
              <div className="bg-white rounded-[6px] border border-slate-200 p-4 shadow-2xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-[#0f3b7d]" />
                      <span>Phạm Vi Áp Dụng Biểu Mẫu</span>
                    </label>
                    <p className="hidden sm:block text-[11px] text-slate-500 mt-0.5">
                      Bạn có thể dùng chung mẫu cho cả chiến dịch hoặc tạo form riêng cho từng trường cụ thể
                    </p>
                  </div>

                  <select
                    value={selectedScope}
                    onChange={(e) => handleScopeChange(e.target.value)}
                    className="w-full sm:w-auto py-2 px-3 rounded-[5px] border border-slate-300 bg-slate-50 hover:bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-[#0f3b7d] cursor-pointer"
                  >
                    <option value="default">📋 Mẫu Form chung của Toàn Chiến Dịch</option>
                    {schoolList.map((s, idx) => {
                      const scopeKey = s.waypoint_id || s.id;
                      const hasCustom = schoolCustomMap[scopeKey];
                      return (
                        <option key={scopeKey || idx} value={scopeKey}>
                          🏫 {s.name} {hasCustom ? '★ (Form riêng)' : '(Dùng mẫu chung)'}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Banner trạng thái của điểm trường */}
                {selectedScope === 'default' ? (
                  <div className="text-[11px] text-blue-800 bg-blue-50/80 p-2.5 rounded-[5px] border border-blue-200 flex items-center gap-2">
                    <Info className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>
                      Đang chỉnh sửa <strong>Mẫu Form chung</strong> cho toàn chiến dịch.
                    </span>
                  </div>
                ) : (
                  <div
                    className={`text-[11px] p-2.5 rounded-[5px] border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      isCustomScope
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          isCustomScope ? 'bg-amber-500 animate-pulse' : 'bg-slate-400'
                        }`}
                      />
                      <span>
                        {isCustomScope ? (
                          <>
                            Điểm trường <strong>{selectedScopeSchoolObj?.name}</strong> đang có{' '}
                            <strong>Form tùy chỉnh riêng biệt</strong>.
                          </>
                        ) : (
                          <>
                            Điểm trường <strong>{selectedScopeSchoolObj?.name}</strong> đang dùng mẫu chung. Khi bạn lưu, hệ thống sẽ tự động tạo một form riêng độc lập cho trường này.
                          </>
                        )}
                      </span>
                    </div>

                    {isCustomScope && (
                      <button
                        type="button"
                        onClick={handleRevertSchoolConfig}
                        disabled={configSaving}
                        className="text-xs font-bold text-red-600 hover:text-red-700 hover:underline flex items-center gap-1 cursor-pointer shrink-0 self-start sm:self-auto"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Khôi phục về mẫu chung</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {configLoading ? (
                <div className="py-16 text-center text-slate-400 bg-white rounded-[6px] border border-slate-200">
                  <div className="w-7 h-7 border-2 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
                  <span className="text-xs font-semibold">Đang tải cấu hình biểu mẫu...</span>
                </div>
              ) : (
                <>
                  {/* CHẾ ĐỘ BIỂU MẪU: FORM NỘI BỘ IRS HOẶC LINK GOOGLE FORM CÓ SẴN */}
                  <div className="bg-white rounded-[6px] border border-slate-200 p-3.5 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <Link2 className="w-4 h-4 text-[#0f3b7d]" />
                      <span>Nguồn Biểu Mẫu Khảo Sát</span>
                    </div>
                    <div className="inline-flex rounded-[5px] border border-slate-200 bg-slate-100 p-0.5 self-start sm:self-auto">
                      <button
                        type="button"
                        onClick={() => setSurveyMode('internal')}
                        className={`px-3 py-1.5 rounded-[4px] text-xs font-bold transition cursor-pointer ${
                          surveyMode === 'internal'
                            ? 'bg-white text-[#0f3b7d] shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Form nội bộ IRS
                      </button>
                      <button
                        type="button"
                        onClick={() => setSurveyMode('google_form')}
                        className={`px-3 py-1.5 rounded-[4px] text-xs font-bold transition cursor-pointer ${
                          surveyMode === 'google_form'
                            ? 'bg-white text-[#0f3b7d] shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Link Google Form có sẵn
                      </button>
                    </div>
                  </div>

                  {surveyMode === 'google_form' ? (
                    <div className="bg-white rounded-[6px] border border-slate-200 shadow-2xs overflow-hidden">
                      <div className="h-2 bg-[#0f3b7d] w-full" />
                      <div className="p-5 space-y-4">
                        {/* 1. CHỌN GOOGLE FORM TỪ GOOGLE DRIVE (Quản lý kết nối tại Cài đặt) */}
                        <div className="rounded-[6px] border border-blue-200/80 bg-blue-50/40 p-4 space-y-3">
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                            <div>
                              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                <CheckCircle2
                                  className={`w-4 h-4 ${
                                    googleStatus.connected ? 'text-emerald-600' : 'text-slate-400'
                                  }`}
                                />
                                <span>Chọn Google Form từ Google Drive</span>
                              </div>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {googleStatus.connected ? (
                                  <>
                                    Tài khoản Google:{' '}
                                    <strong className="text-slate-800">{googleStatus.google_email || 'Google'}</strong>{' '}
                                    (quản lý tại mục <strong>Cài đặt</strong>).
                                  </>
                                ) : (
                                  'Chưa kết nối tài khoản Google. Vui lòng vào mục Cài đặt để kết nối 1 lần, sau đó chọn form trực tiếp tại đây.'
                                )}
                              </p>
                            </div>

                            {googleStatusLoading ? (
                              <span className="text-xs text-slate-400 font-medium">Đang kiểm tra...</span>
                            ) : googleStatus.connected ? (
                              <button
                                type="button"
                                onClick={() => loadDriveForms(driveSearch, currentDriveFolderId, true)}
                                disabled={loadingDriveForms}
                                className="px-2.5 py-1.5 rounded-[5px] bg-white border border-slate-300 hover:border-[#0f3b7d] text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer transition shrink-0"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${loadingDriveForms ? 'animate-spin' : ''}`} />
                                <span>Tải lại danh sách</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={handleGoToSettingsForGoogle}
                                className="px-3.5 py-2 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition shrink-0"
                              >
                                <Settings className="w-3.5 h-3.5" />
                                <span>Đi tới Cài đặt để kết nối</span>
                              </button>
                            )}
                          </div>

                          {/* Trình duyệt thư mục & Google Form trong Google Drive */}
                          {googleStatus.connected && (
                            <div className="space-y-2 pt-1">
                              <div className="flex gap-2">
                                <div className="relative flex-1">
                                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                                  <input
                                    type="text"
                                    value={driveSearch}
                                    onChange={(e) => setDriveSearch(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        loadDriveForms(driveSearch, currentDriveFolderId);
                                      }
                                    }}
                                    placeholder="Tìm thư mục hoặc Google Form trong Drive..."
                                    className="w-full pl-8 pr-3 py-1.5 rounded-[5px] border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:border-[#0f3b7d]"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => loadDriveForms(driveSearch, currentDriveFolderId)}
                                  disabled={loadingDriveForms}
                                  className="px-3 py-1.5 rounded-[5px] bg-white border border-slate-300 hover:border-[#0f3b7d] text-xs font-bold text-slate-700 cursor-pointer transition"
                                >
                                  Tìm
                                </button>
                              </div>

                              {/* Thanh đường dẫn thư mục (Breadcrumb giống File Explorer) */}
                              <div className="flex items-center gap-1 flex-wrap bg-white px-2.5 py-1.5 rounded-[5px] border border-slate-200 text-[11px]">
                                {driveBreadcrumbs.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleNavigateBreadcrumb(driveBreadcrumbs.length - 2)}
                                    className="p-1 mr-1 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                                    title="Quay lại thư mục trước"
                                  >
                                    <ArrowLeft className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {driveBreadcrumbs.map((crumb, idx) => {
                                  const isLast = idx === driveBreadcrumbs.length - 1;
                                  return (
                                    <span key={crumb.id} className="inline-flex items-center gap-1">
                                      {idx > 0 && <ChevronRight className="w-3 h-3 text-slate-400" />}
                                      <button
                                        type="button"
                                        onClick={() => handleNavigateBreadcrumb(idx)}
                                        className={`px-1.5 py-0.5 rounded transition cursor-pointer ${
                                          isLast
                                            ? 'font-bold text-[#0f3b7d] bg-blue-50/70'
                                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                        }`}
                                      >
                                        {crumb.name}
                                      </button>
                                    </span>
                                  );
                                })}
                                {driveSearch.trim() && (
                                  <span className="ml-auto text-[10px] text-slate-400">
                                    Kết quả tìm: &quot;{driveSearch.trim()}&quot;
                                  </span>
                                )}
                              </div>

                              <div className="bg-white rounded-[5px] border border-slate-200 max-h-56 overflow-y-auto divide-y divide-slate-100">
                                {loadingDriveForms ? (
                                  <div className="py-6 text-center text-xs text-slate-400">
                                    Đang tải thư mục & biểu mẫu từ Google Drive...
                                  </div>
                                ) : driveForms.length === 0 ? (
                                  <div className="py-6 text-center text-xs text-slate-400">
                                    Thư mục này chưa có thư mục con hay Google Form nào.
                                  </div>
                                ) : (
                                  driveForms.map((f) => {
                                    if (f.is_folder) {
                                      return (
                                        <button
                                          key={f.form_id}
                                          type="button"
                                          onMouseEnter={() => handlePrefetchDriveFolder(f.form_id)}
                                          onClick={() => handleOpenDriveFolder(f)}
                                          className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs text-slate-800 hover:bg-amber-50/60 transition cursor-pointer"
                                        >
                                          <span className="flex items-center gap-2 min-w-0">
                                            <Folder className="w-4 h-4 text-amber-500 fill-amber-100 shrink-0" />
                                            <span className="font-semibold truncate">{f.name}</span>
                                          </span>
                                          <span className="text-[11px] text-slate-400 flex items-center gap-0.5 shrink-0">
                                            <span>Mở</span>
                                            <ChevronRight className="w-3.5 h-3.5" />
                                          </span>
                                        </button>
                                      );
                                    }

                                    const isSelected = googleFormId === f.form_id;
                                    const isPicking = selectingFormId === f.form_id;
                                    return (
                                      <button
                                        key={f.form_id}
                                        type="button"
                                        onClick={() => handlePickDriveForm(f)}
                                        disabled={!!selectingFormId}
                                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition cursor-pointer ${
                                          isSelected
                                            ? 'bg-blue-50 text-[#0f3b7d] font-bold'
                                            : 'hover:bg-slate-50 text-slate-700'
                                        }`}
                                      >
                                        <span className="flex items-center gap-2 min-w-0">
                                          <FileText className="w-4 h-4 text-purple-600 shrink-0" />
                                          <span className="truncate">{f.name}</span>
                                        </span>
                                        <span className="text-[11px] shrink-0">
                                          {isPicking ? (
                                            'Đang chọn...'
                                          ) : isSelected ? (
                                            <span className="text-emerald-600 font-bold flex items-center gap-1">
                                              <Check className="w-3.5 h-3.5" /> Đã chọn
                                            </span>
                                          ) : (
                                            <span className="text-[#0f3b7d] font-semibold">Chọn</span>
                                          )}
                                        </span>
                                      </button>
                                    );
                                  })
                                )}
                              </div>

                              {googleFormId && (
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-[5px] px-3 py-2">
                                  <span>
                                    Đang gắn: <strong>{googleFormName || googleFormId}</strong> — Tự động đồng bộ theo 3 lớp chống trùng.
                                  </span>
                                  <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer shrink-0">
                                    <input
                                      type="checkbox"
                                      checked={includeHistorical}
                                      onChange={(e) => setIncludeHistorical(e.target.checked)}
                                      className="rounded border-slate-300"
                                    />
                                    <span>Lấy cả phiếu cũ trước lúc gắn</span>
                                  </label>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* 2. ĐƯỜNG DẪN GOOGLE FORM (Tự điền khi chọn từ Drive hoặc dán thủ công) */}
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1.5">
                            Đường dẫn Google Form <span className="text-red-500">*</span>
                          </label>
                          <input
                            type="url"
                            value={externalGoogleFormUrl}
                            onChange={(e) => setExternalGoogleFormUrl(e.target.value)}
                            placeholder="https://docs.google.com/forms/d/e/.../viewform"
                            className="w-full px-3 py-2 rounded-[5px] border border-slate-300 text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-[#0f3b7d]"
                          />
                          <p className="text-[11px] text-slate-500 mt-1">
                            Tự động điền khi chọn form từ Drive ở trên (hoặc bạn có thể dán link thủ công).
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                  {/* GOOGLE FORM HEADER CARD */}
                  <div className="bg-white rounded-[6px] border border-slate-200 shadow-2xs overflow-hidden">
                    <div className="h-2 bg-[#0f3b7d] w-full" />
                    <div className="p-5 sm:p-6 space-y-4">
                      <div>
                        <input
                          type="text"
                          value={formTitle}
                          onChange={(e) => setFormTitle(e.target.value)}
                          placeholder="Tiêu đề biểu mẫu khảo sát..."
                          className="w-full text-lg sm:text-xl font-bold text-slate-900 border-b border-transparent hover:border-slate-300 focus:border-[#0f3b7d] focus:focus:outline-none py-1 transition"
                        />
                      </div>

                      <div>
                        <textarea
                          value={formDescription}
                          onChange={(e) => setFormDescription(e.target.value)}
                          rows={2}
                          placeholder="Mô tả biểu mẫu / Lời chào gửi đến học sinh..."
                          className="w-full text-xs sm:text-sm text-slate-600 border-b border-transparent hover:border-slate-300 focus:border-[#0f3b7d] focus:focus:outline-none py-1 transition resize-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* DANH SÁCH CÁC CÂU HỎI */}
                  <div className="space-y-3">
                    {questions.map((q, qIndex) => {
                      const isActive = activeQuestionId === q.id;
                      return (
                        <div
                          key={q.id || qIndex}
                          onClick={() => setActiveQuestionId(q.id)}
                          className={`bg-white rounded-[6px] border transition shadow-2xs overflow-hidden ${
                            isActive
                              ? 'border-l-4 border-l-[#0f3b7d] border-slate-300 shadow-xs'
                              : 'border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div className="p-4 sm:p-5 space-y-4">
                            {/* Header câu hỏi: Số thứ tự, Tiêu đề & Chọn loại câu hỏi */}
                            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                              <div className="flex items-center gap-2 flex-1">
                                <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 font-bold text-xs flex items-center justify-center shrink-0">
                                  {qIndex + 1}
                                </span>
                                <input
                                  type="text"
                                  value={q.title}
                                  onChange={(e) =>
                                    handleUpdateQuestion(qIndex, 'title', e.target.value)
                                  }
                                  placeholder="Nhập nội dung câu hỏi..."
                                  className="flex-1 text-xs sm:text-sm font-bold text-slate-800 bg-slate-50 hover:bg-white focus:bg-white px-3 py-2 rounded-[4px] border border-slate-200 focus:border-[#0f3b7d] focus:focus:outline-none"
                                />
                              </div>

                              {/* Dropdown chọn loại câu hỏi */}
                              <div className="sm:w-56 shrink-0">
                                <select
                                  value={q.type}
                                  onChange={(e) =>
                                    handleUpdateQuestion(
                                      qIndex,
                                      'type',
                                      e.target.value as SurveyQuestionType
                                    )
                                  }
                                  className="w-full py-2 px-3 rounded-[4px] border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 focus:focus:outline-none focus:border-[#0f3b7d] cursor-pointer"
                                >
                                  <option value="text">Trả lời ngắn (Text)</option>
                                  <option value="textarea">Đoạn văn dài (Textarea)</option>
                                  <option value="radio">Trắc nghiệm 1 đáp án (Radio)</option>
                                  <option value="checkbox">Hộp kiểm nhiều đáp án (Checkbox)</option>
                                  <option value="dropdown">Menu thả xuống (Dropdown)</option>
                                </select>
                              </div>
                            </div>

                            {/* Vùng hiển thị tùy chọn hoặc gợi ý placeholder */}
                            {(q.type === 'text' || q.type === 'textarea') && (
                              <div className="pl-8">
                                <input
                                  type="text"
                                  value={q.placeholder || ''}
                                  onChange={(e) =>
                                    handleUpdateQuestion(qIndex, 'placeholder', e.target.value)
                                  }
                                  placeholder="Văn bản gợi ý hiển thị mờ trong ô nhập (placeholder)..."
                                  className="w-full text-xs text-slate-500 bg-slate-50 px-3 py-2 rounded-[4px] border border-dashed border-slate-200 focus:border-[#0f3b7d] focus:focus:outline-none"
                                />
                              </div>
                            )}

                            {['radio', 'checkbox', 'dropdown'].includes(q.type) && (
                              <div className="pl-8 space-y-2">
                                {(q.options || []).map((opt, optIdx) => (
                                  <div key={optIdx} className="flex items-center gap-2">
                                    <span className="text-slate-400 shrink-0">
                                      {q.type === 'radio' && <CircleDot className="w-3.5 h-3.5" />}
                                      {q.type === 'checkbox' && <CheckSquare className="w-3.5 h-3.5" />}
                                      {q.type === 'dropdown' && (
                                        <span className="text-[11px] font-mono font-bold">
                                          {optIdx + 1}.
                                        </span>
                                      )}
                                    </span>
                                    <input
                                      type="text"
                                      value={opt}
                                      onChange={(e) =>
                                        handleUpdateOption(qIndex, optIdx, e.target.value)
                                      }
                                      placeholder={`Tùy chọn ${optIdx + 1}`}
                                      className="flex-1 text-xs text-slate-700 px-2.5 py-1.5 rounded-[4px] border border-slate-200 focus:border-[#0f3b7d] focus:focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteOption(qIndex, optIdx)}
                                      className="p-1 text-slate-400 hover:text-red-500 transition cursor-pointer"
                                      title="Xóa lựa chọn này"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}

                                <div className="pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleAddOption(qIndex)}
                                    className="text-xs font-bold text-[#0f3b7d] hover:underline flex items-center gap-1 cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    <span>Thêm tùy chọn</span>
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Footer card: Di chuyển, Sao chép, Xóa, Bắt buộc */}
                            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleMoveQuestion(qIndex, 'up')}
                                  disabled={qIndex === 0}
                                  className="p-1.5 rounded-[4px] text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                                  title="Di chuyển lên trên"
                                >
                                  <ChevronUp className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMoveQuestion(qIndex, 'down')}
                                  disabled={qIndex === questions.length - 1}
                                  className="p-1.5 rounded-[4px] text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                                  title="Di chuyển xuống dưới"
                                >
                                  <ChevronDown className="w-4 h-4" />
                                </button>
                              </div>

                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => handleDuplicateQuestion(qIndex)}
                                  className="p-1.5 rounded-[4px] text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  title="Nhân bản câu hỏi này"
                                >
                                  <Copy className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDeleteQuestion(qIndex)}
                                  className="p-1.5 rounded-[4px] text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                  title="Xóa câu hỏi này"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>

                                <div className="h-4 w-px bg-slate-200" />

                                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                                  <span>Bắt buộc</span>
                                  <input
                                    type="checkbox"
                                    checked={q.required}
                                    onChange={(e) =>
                                      handleUpdateQuestion(qIndex, 'required', e.target.checked)
                                    }
                                    className="w-4 h-4 text-[#0f3b7d] rounded cursor-pointer"
                                  />
                                </label>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* NÚT THÊM CÂU HỎI MỚI */}
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => handleAddQuestion('text')}
                      className="px-5 py-2.5 rounded-[5px] bg-white border border-dashed border-slate-300 hover:border-[#0f3b7d] text-slate-700 hover:text-[#0f3b7d] text-xs font-bold flex items-center gap-2 shadow-2xs transition cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Thêm Câu Hỏi Mới</span>
                    </button>
                  </div>
                    </>
                  )}

                  {/* THANH LƯU CẤU HÌNH DƯỚI CÙNG */}
                  <div className="sticky bottom-0 bg-white/95 backdrop-blur-xs p-4 rounded-[6px] border border-slate-200 shadow-md flex items-center justify-between gap-3 mt-6">
                    <div className="text-xs text-slate-500">
                      {surveyMode === 'google_form' ? (
                        <span>
                          Chế độ: <strong className="text-[#0f3b7d]">Google Form có sẵn</strong>
                        </span>
                      ) : (
                        <span>
                          Tổng số câu hỏi: <strong className="text-slate-800">{questions.length}</strong>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      {saveSuccess && (
                        <span className="text-xs font-bold text-emerald-600 flex items-center gap-1 animate-in fade-in">
                          <Check className="w-4 h-4" />
                          Đã lưu thành công!
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={handleSaveConfig}
                        disabled={configSaving}
                        className="px-5 py-2.5 rounded-[5px] bg-[#0f3b7d] hover:bg-[#0c2f64] disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-xs transition"
                      >
                        <Save className="w-4 h-4" />
                        <span>
                          {configSaving
                            ? 'Đang lưu...'
                            : selectedScope === 'default'
                            ? 'Lưu Cấu Hình Chung Chiến Dịch'
                            : `Lưu Cấu Hình Cho ${selectedScopeSchoolObj?.name || 'Điểm Trường'}`}
                        </span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ============================================================ */}
          {/* TAB 3: PHIẾU ĐÃ NỘP (CÓ MODAL XEM CHI TIẾT TỪNG PHIẾU)       */}
          {/* ============================================================ */}
          {activeTab === 'responses' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-white p-3.5 rounded-[6px] border border-slate-200">
                <div className="flex items-center gap-2">
                  <div className="text-xs sm:text-sm font-semibold text-slate-600">
                    Tổng số phiếu đã thu được:{' '}
                    <strong className="text-slate-900 text-base">{responses.length}</strong> học sinh
                  </div>
                  <button
                    type="button"
                    onClick={() => loadResponses(false)}
                    className="p-1 rounded-[5px] text-slate-400 hover:text-slate-700 transition cursor-pointer"
                    title="Tải lại danh sách"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${responsesLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(googleFormId || campaign?.survey_config?.google_form_id) && (
                    <button
                      type="button"
                      onClick={handleSyncGoogleNow}
                      disabled={syncingGoogle}
                      className="px-3 py-2 rounded-[5px] bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#0f3b7d] disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shrink-0"
                      title="Kéo ngay các phiếu mới nhất từ Google Form"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingGoogle ? 'animate-spin' : ''}`} />
                      <span>{syncingGoogle ? 'Đang đồng bộ...' : 'Đồng bộ Google Form'}</span>
                    </button>
                  )}

                  {schoolList.length > 0 && (
                    <>
                      <select
                        value={importSchoolId || selectedSchoolId || schoolList[0]?.waypoint_id || schoolList[0]?.id || ''}
                        onChange={(e) => setImportSchoolId(e.target.value)}
                        className="py-1.5 px-2.5 rounded-[5px] border border-slate-300 bg-slate-50 text-xs font-medium text-slate-700 max-w-[180px] truncate"
                        title="Chọn điểm trường nhận phiếu khi Import"
                      >
                        {schoolList.map((s, idx) => (
                          <option key={s.waypoint_id || s.id || idx} value={s.waypoint_id || s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>

                      <input
                        ref={importFileRef}
                        type="file"
                        accept=".csv,.xlsx,.xls"
                        onChange={handleImportCsvFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => importFileRef.current?.click()}
                        disabled={importingCsv}
                        className="px-3 py-2 rounded-[5px] bg-white border border-slate-300 hover:border-[#0f3b7d] hover:text-[#0f3b7d] disabled:opacity-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shrink-0"
                        title="Import file CSV/Excel tải từ Google Sheets"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{importingCsv ? 'Đang import...' : 'Import CSV/Excel'}</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={async () => {
                      if (googleConnected) {
                        try {
                          setExportingSheet(true);
                          const { title, headerRow, dataRows } = buildSurveyExportPayload(responses, campaign.name);
                          const todayLabel = new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
                          await exportAndOpenGoogleSheet({
                            file_name: `Khao_sat_${campaign.name}_${todayLabel}`,
                            sheet_title: title,
                            headers: headerRow,
                            rows: dataRows,
                            campaign_name: campaign.name,
                            date_label: todayLabel,
                          });
                        } catch {
                          // Đã thông báo lỗi trong helper
                        } finally {
                          setExportingSheet(false);
                        }
                        return;
                      }
                      await exportSurveysToExcel(responses, campaign.name);
                    }}
                    disabled={responses.length === 0 || exportingSheet}
                    className="px-4 py-2 rounded-[5px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition shrink-0"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>
                      {googleConnected
                        ? (exportingSheet ? 'Đang mở Sheets...' : `Mở Google Sheets (${responses.length})`)
                        : `Xuất Excel (${responses.length})`}
                    </span>
                  </button>
                </div>
              </div>

              {/* Table / Mobile Accordion */}
              <div className="bg-white rounded-[6px] border border-slate-200 overflow-hidden shadow-xs">
                <div className="md:hidden">
                  {responsesLoading ? (
                    <div className="py-8 text-center text-slate-400">
                      <div className="w-6 h-6 border-2 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
                      <span className="text-xs">Đang tải phiếu khảo sát...</span>
                    </div>
                  ) : (
                    <MobileAccordionList
                      items={responses}
                      getKey={(item: any, idx: number) => item.id || idx}
                      emptyText="Chưa có học sinh nào nộp phiếu"
                      className="border-0 rounded-none"
                      renderSummary={(item: any) => ({
                        title: item.student_name || 'Học sinh',
                        subtitle: `${item.phone || '--'} • ${item.school_name || 'Điểm trường'}`,
                        badge: item.grade ? (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                            {item.grade}
                          </span>
                        ) : undefined,
                      })}
                      renderDetails={(item: any) => (
                        <div className="space-y-1.5">
                          <div>
                            <span className="text-slate-500">SĐT:</span>{' '}
                            <a href={`tel:${item.phone}`} className="font-mono font-bold text-blue-700">
                              {item.phone}
                            </a>
                          </div>
                          {Array.isArray(item.interested_majors) && item.interested_majors.length > 0 && (
                            <div>
                              <span className="text-slate-500">Ngành:</span> {item.interested_majors.join(', ')}
                            </div>
                          )}
                          <div className="flex items-center justify-between pt-1">
                            <span className="text-[11px] text-slate-400">{item.created_at || ''}</span>
                            <button
                              type="button"
                              onClick={() => setSelectedResponseForDetail(item)}
                              className="px-2.5 py-1 rounded-[4px] bg-[#0f3b7d] text-white font-bold text-[11px] cursor-pointer"
                            >
                              Chi tiết
                            </button>
                          </div>
                        </div>
                      )}
                    />
                  )}
                </div>
                <div className="hidden md:block overflow-x-auto max-h-[50vh]">
                  <table className="w-full text-left text-xs text-slate-600">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px] tracking-wider sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3 text-center w-10">STT</th>
                        <th className="py-2.5 px-3">Học sinh</th>
                        <th className="py-2.5 px-3">SĐT</th>
                        <th className="py-2.5 px-3">Điểm trường</th>
                        <th className="py-2.5 px-3">Ngành / Câu trả lời</th>
                        <th className="py-2.5 px-3">Thời gian</th>
                        <th className="py-2.5 px-3 text-right">Chi tiết</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {responsesLoading ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400">
                            <div className="w-6 h-6 border-2 border-blue-600/30 border-t-[#0f3b7d] rounded-full animate-spin mx-auto mb-2" />
                            <span>Đang tải phiếu khảo sát...</span>
                          </td>
                        </tr>
                      ) : responses.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400">
                            <ClipboardList className="w-8 h-8 mx-auto text-slate-300 mb-1" />
                            <p className="font-semibold text-slate-600 text-xs">
                              Chiến dịch này chưa có học sinh nào nộp phiếu
                            </p>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              Hãy tải mã QR và giới thiệu cho các em học sinh quét khi đến trường!
                            </p>
                          </td>
                        </tr>
                      ) : (
                        responses.map((item, idx) => (
                          <tr key={item.id || idx} className="hover:bg-slate-50/70 transition">
                            <td className="py-2.5 px-3 text-center text-slate-400">{idx + 1}</td>
                            <td className="py-2.5 px-3">
                              <span className="font-bold text-slate-800">{item.student_name}</span>
                              {item.grade && (
                                <span className="ml-1 px-1.5 py-0.2 rounded bg-slate-100 text-[10px] text-slate-600 font-semibold">
                                  {item.grade}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-blue-700 whitespace-nowrap">
                              {item.phone}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-slate-700 line-clamp-1 max-w-[150px]">
                              {item.school_name}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex flex-wrap gap-1 max-w-xs">
                                {Array.isArray(item.interested_majors) &&
                                  item.interested_majors.map((m: string, mIdx: number) => (
                                    <span
                                      key={mIdx}
                                      className="px-1.5 py-0.2 rounded bg-blue-50 text-[#0f3b7d] text-[10px] font-semibold truncate max-w-[200px]"
                                    >
                                      {m}
                                    </span>
                                  ))}
                                {(() => {
                                  if (!item.answers || typeof item.answers !== 'object') return null;
                                  const customKeys = Object.keys(item.answers).filter(
                                    (k) => !['student_name', 'phone', 'grade', 'majors', 'notes'].includes(k)
                                  );
                                  if (customKeys.length === 0) return null;
                                  return (
                                    <span
                                      className="px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 text-[10px] font-bold"
                                      title={customKeys.join(', ')}
                                    >
                                      +{customKeys.length} câu hỏi mở rộng
                                    </span>
                                  );
                                })()}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-slate-500 text-[11px]">
                              {item.created_at}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedResponseForDetail(item)}
                                className="px-2.5 py-1 rounded-[4px] bg-slate-100 hover:bg-[#0f3b7d] hover:text-white text-slate-700 font-bold text-[11px] transition cursor-pointer"
                              >
                                Xem
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Bottom Footer */}
        <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-between shrink-0">
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>Hệ thống Khảo sát Tuyển sinh Thông minh • Mã QR Động</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-[5px] border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold text-xs transition cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>

      {/* POPUP XEM CHI TIẾT CÂU TRẢ LỜI CỦA 1 HỌC SINH */}
      {selectedResponseForDetail && (
        <div className="fixed inset-0 z-[10000] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full flex flex-col max-h-[85vh] overflow-hidden border border-slate-300 animate-in fade-in zoom-in-95">
            <div className="px-5 py-3.5 bg-white border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#0f3b7d] border border-blue-100 flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Chi Tiết Phiếu Khảo Sát</h3>
                  <p className="text-[11px] text-slate-500">{selectedResponseForDetail.student_name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedResponseForDetail(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div className="p-3 bg-slate-50 rounded-[5px] border border-slate-200 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Họ và tên:</span>
                  <span className="font-bold text-slate-800">
                    {selectedResponseForDetail.student_name}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Số điện thoại:</span>
                  <span className="font-bold text-blue-700 font-mono">
                    {selectedResponseForDetail.phone}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Điểm trường:</span>
                  <span className="font-semibold text-slate-700">
                    {selectedResponseForDetail.school_name}
                  </span>
                </div>
                {selectedResponseForDetail.grade && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Khối lớp:</span>
                    <span className="font-semibold text-slate-700">
                      {selectedResponseForDetail.grade}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">Thời gian nộp:</span>
                  <span className="text-slate-600">{selectedResponseForDetail.created_at}</span>
                </div>
              </div>

              {/* Ngành quan tâm */}
              {Array.isArray(selectedResponseForDetail.interested_majors) &&
                selectedResponseForDetail.interested_majors.length > 0 && (
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Ngành học quan tâm:</label>
                    <div className="flex flex-wrap gap-1">
                      {selectedResponseForDetail.interested_majors.map((m: string, i: number) => (
                        <span
                          key={i}
                          className="px-2 py-0.5 bg-blue-50 text-[#0f3b7d] rounded-[4px] font-semibold text-[11px]"
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

              {/* Các câu trả lời tùy biến khác trong answers */}
              {selectedResponseForDetail.answers &&
                Object.keys(selectedResponseForDetail.answers).length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <label className="font-bold text-slate-800 block">
                      Các câu hỏi bổ sung (Tùy biến):
                    </label>
                    <div className="space-y-2">
                      {Object.entries(selectedResponseForDetail.answers).map(([key, val], aIdx) => {
                        if (['student_name', 'phone', 'grade', 'majors', 'notes'].includes(key)) {
                          return null;
                        }
                        return (
                          <div
                            key={aIdx}
                            className="p-2.5 rounded-[5px] bg-slate-50 border border-slate-200"
                          >
                            <span className="font-bold text-slate-700 block mb-1">{key}</span>
                            <span className="text-slate-900 font-medium">
                              {Array.isArray(val) ? val.join(', ') : String(val || '—')}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              {/* Ghi chú */}
              {selectedResponseForDetail.notes && (
                <div className="space-y-1 pt-2 border-t border-slate-100">
                  <label className="font-bold text-slate-700 block">Ghi chú & Nguyện vọng khác:</label>
                  <p className="p-2.5 rounded-[5px] bg-amber-50/60 border border-amber-200 text-slate-800 italic">
                    "{selectedResponseForDetail.notes}"
                  </p>
                </div>
              )}
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedResponseForDetail(null)}
                className="px-4 py-1.5 rounded-[4px] bg-[#0f3b7d] text-white font-bold text-xs"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </Portal>
  );
}

export default CampaignSurveyModal;
