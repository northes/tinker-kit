package main

import (
	"errors"

	"tinkerkit/internal/jsonpipeline"
)

// 以下类型别名保持 Wails 导出签名与 frontend/bindings 完全一致。
type PipelineItem = jsonpipeline.PipelineItem
type PipelineError = jsonpipeline.PipelineError
type CompletionOption = jsonpipeline.CompletionOption
type PipelinePair = jsonpipeline.PipelinePair
type PipelineSessionInfo = jsonpipeline.PipelineSessionInfo
type UpdatePipelineStateRequest = jsonpipeline.UpdatePipelineStateRequest
type UpdatePipelineStateResult = jsonpipeline.UpdatePipelineStateResult
type PipelineResultPayload = jsonpipeline.PipelineResultPayload
type ReadPipelineResultPageRequest = jsonpipeline.ReadPipelineResultPageRequest
type PipelineResultPage = jsonpipeline.PipelineResultPage
type QueryPipelineCompletionRequest = jsonpipeline.QueryPipelineCompletionRequest
type PipelineCompletionResponse = jsonpipeline.PipelineCompletionResponse
type ReadPipelineTableRequest = jsonpipeline.ReadPipelineTableRequest
type PipelineTablePage = jsonpipeline.PipelineTablePage
type JSONInspectionResult = jsonpipeline.JSONInspectionResult
type JSONTransformRequest = jsonpipeline.JSONTransformRequest
type JSONTransformResult = jsonpipeline.JSONTransformResult
type JSONValidationResult = jsonpipeline.JSONValidationResult
type JSONConvertRequest = jsonpipeline.JSONConvertRequest
type JSONConvertError = jsonpipeline.JSONConvertError
type JSONConvertResult = jsonpipeline.JSONConvertResult
type JSONRepairResult = jsonpipeline.JSONRepairResult
type JSONPathError = jsonpipeline.JSONPathError
type JSONPathResult = jsonpipeline.JSONPathResult
type JSONPathCompletionRequest = jsonpipeline.JSONPathCompletionRequest

// JSONPipelineService 是暴露给 Wails 前端的薄门面，所有 JSON 解析、转换、
// 操作与流水线状态均由 internal/jsonpipeline.Service 承载。
type JSONPipelineService struct {
	svc *jsonpipeline.Service
}

func NewJSONPipelineService() *JSONPipelineService {
	return &JSONPipelineService{svc: jsonpipeline.NewService()}
}

func (s *JSONPipelineService) ServiceName() string                    { return "JSONPipelineService" }
func (s *JSONPipelineService) setEventEmitter(emit func(string, any)) { s.svc.SetEventEmitter(emit) }
func (s *JSONPipelineService) shutdown()                              { s.svc.Shutdown() }

func (s *JSONPipelineService) OpenPipelineSession() PipelineSessionInfo {
	return s.svc.OpenPipelineSession()
}

func (s *JSONPipelineService) ClosePipelineSession(sessionID string) {
	s.svc.ClosePipelineSession(sessionID)
}

func (s *JSONPipelineService) UpdatePipelineState(req UpdatePipelineStateRequest) UpdatePipelineStateResult {
	return s.svc.UpdatePipelineState(req)
}

func (s *JSONPipelineService) GetPipelineResultText(resultID string) (string, error) {
	text, err := s.svc.GetPipelineResultText(resultID)
	if err != nil {
		var resultErr *jsonpipeline.ResultError
		if errors.As(err, &resultErr) {
			return "", userError(resultErr.Key)
		}
		return "", err
	}
	return text, nil
}

func (s *JSONPipelineService) ReadPipelineResultPage(req ReadPipelineResultPageRequest) PipelineResultPage {
	return s.svc.ReadPipelineResultPage(req)
}

func (s *JSONPipelineService) ReadPipelineTablePage(req ReadPipelineTableRequest) PipelineTablePage {
	return s.svc.ReadPipelineTablePage(req)
}

func (s *JSONPipelineService) QueryPipelineCompletion(req QueryPipelineCompletionRequest) PipelineCompletionResponse {
	return s.svc.QueryPipelineCompletion(req)
}

func (s *JSONPipelineService) InspectJSON(source string) JSONInspectionResult {
	return s.svc.InspectJSON(source)
}

func (s *JSONPipelineService) ValidateJSON(source string) JSONValidationResult {
	return s.svc.ValidateJSON(source)
}

func (s *JSONPipelineService) TransformJSON(req JSONTransformRequest) JSONTransformResult {
	return s.svc.TransformJSON(req)
}

func (s *JSONPipelineService) ConvertJSON(req JSONConvertRequest) JSONConvertResult {
	return s.svc.ConvertJSON(req)
}

func (s *JSONPipelineService) RepairJSON(source string) JSONRepairResult {
	return s.svc.RepairJSON(source)
}

func (s *JSONPipelineService) EvaluateJSONPath(source, path string) JSONPathResult {
	return s.svc.EvaluateJSONPath(source, path)
}

func (s *JSONPipelineService) QueryJSONPathCompletion(req JSONPathCompletionRequest) PipelineCompletionResponse {
	return s.svc.QueryJSONPathCompletion(req)
}
