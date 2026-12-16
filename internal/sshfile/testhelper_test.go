package sshfile

import (
	"sync"

	internalssh "tinkerkit/internal/ssh"
)

type memConfigStore struct {
	mu       sync.Mutex
	snapshot ConfigSnapshot
}

func newMemConfigStore(snapshot ConfigSnapshot) *memConfigStore {
	if snapshot.TaskConcurrency <= 0 {
		snapshot.TaskConcurrency = 2
	}
	if snapshot.TaskChunkConcurrency <= 0 {
		snapshot.TaskChunkConcurrency = 4
	}
	if snapshot.Language == "" {
		snapshot.Language = "zh-CN"
	}
	return &memConfigStore{snapshot: snapshot}
}

func (m *memConfigStore) Snapshot() ConfigSnapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	snap := m.snapshot
	snap.FileSources = CopyFileSources(m.snapshot.FileSources)
	snap.SSHProfiles = internalssh.CopyProfiles(m.snapshot.SSHProfiles)
	return snap
}

func (m *memConfigStore) UpdateFileSources(mutator func(sources []FileSource, profiles []internalssh.Profile) ([]FileSource, error)) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	next, err := mutator(CopyFileSources(m.snapshot.FileSources), internalssh.CopyProfiles(m.snapshot.SSHProfiles))
	if err != nil {
		return err
	}
	m.snapshot.FileSources = CopyFileSources(next)
	return nil
}

func newTestFileService(snapshot ConfigSnapshot) (*Service, *memConfigStore) {
	store := newMemConfigStore(snapshot)
	return NewService(Options{Store: store}), store
}
