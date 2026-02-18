class RAGChatbot {
    constructor() {
        this.chatMessages = document.getElementById('chatMessages');
        this.userInput = document.getElementById('userInput');
        this.chatForm = document.getElementById('chatForm');
        this.sendButton = document.getElementById('sendButton');
        this.newChatBtn = document.getElementById('newChatBtn');
        this.uploadArea = document.getElementById('uploadArea');
        this.pdfUpload = document.getElementById('pdfUpload');
        this.uploadProgress = document.getElementById('uploadProgress');
        this.documentsList = document.getElementById('documentsList');
        this.clearDocsBtn = document.getElementById('clearDocsBtn');
        
        this.chatHistory = [];
        this.currentChatId = Date.now();
        
        this.init();
    }
    
    init() {
        this.chatForm.addEventListener('submit', (e) => this.handleSubmit(e));
        this.userInput.addEventListener('input', () => this.autoResize());
        this.userInput.addEventListener('keydown', (e) => this.handleKeyDown(e));
        this.newChatBtn.addEventListener('click', () => this.startNewChat());
        
        // PDF Upload handlers
        this.setupPDFUpload();
        
        // Load documents list
        this.loadDocuments();
        
        // Load chat history
        this.loadChatHistory();
    }
    
    setupPDFUpload() {
        // Click to upload
        this.uploadArea.addEventListener('click', () => {
            this.pdfUpload.click();
        });
        
        // Drag and drop
        this.uploadArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            this.uploadArea.classList.add('dragover');
        });
        
        this.uploadArea.addEventListener('dragleave', () => {
            this.uploadArea.classList.remove('dragover');
        });
        
        this.uploadArea.addEventListener('drop', (e) => {
            e.preventDefault();
            this.uploadArea.classList.remove('dragover');
            
            const files = e.dataTransfer.files;
            if (files.length > 0 && files[0].type === 'application/pdf') {
                this.uploadPDF(files[0]);
            } else {
                alert('Please drop a PDF file');
            }
        });
        
        // File input change
        this.pdfUpload.addEventListener('change', (e) => {
            if (e.target.files.length > 0) {
                this.uploadPDF(e.target.files[0]);
            }
        });
        
        // Clear documents
        this.clearDocsBtn.addEventListener('click', () => {
            if (confirm('Are you sure you want to clear all PDFs?')) {
                this.clearDocuments();
            }
        });
    }
    
    async uploadPDF(file) {
        const formData = new FormData();
        formData.append('pdf', file);
        
        // Show progress
        this.uploadProgress.style.display = 'block';
        const progressBar = this.uploadProgress.querySelector('.progress-bar');
        progressBar.style.width = '0%';
        
        try {
            const response = await fetch('/api/upload-pdf', {
                method: 'POST',
                body: formData
            });
            
            const result = await response.json();
            
            if (result.success) {
                progressBar.style.width = '100%';
                setTimeout(() => {
                    this.uploadProgress.style.display = 'none';
                }, 1000);
                
                this.addSystemMessage(`✅ PDF uploaded: ${file.name} (${result.chunks} chunks created)`);
                this.loadDocuments();
            } else {
                throw new Error(result.error);
            }
        } catch (error) {
            console.error('Upload error:', error);
            this.uploadProgress.style.display = 'none';
            alert('Failed to upload PDF: ' + error.message);
        }
        
        this.pdfUpload.value = '';
    }
    
    async loadDocuments() {
        try {
            const response = await fetch('/api/documents');
            const data = await response.json();
            
            this.documentsList.innerHTML = '';
            
            if (data.documents.length === 0) {
                this.documentsList.innerHTML = '<p class="no-docs">No PDFs uploaded yet</p>';
                return;
            }
            
            data.documents.forEach(doc => {
                const docItem = document.createElement('div');
                docItem.className = 'doc-item';
                docItem.innerHTML = `
                    <i class="fas fa-file-pdf"></i>
                    <span class="doc-name">${doc.filename}</span>
                    <span class="doc-size">${doc.chunks} chunks</span>
                `;
                this.documentsList.appendChild(docItem);
            });
        } catch (error) {
            console.error('Error loading documents:', error);
        }
    }
    
    async clearDocuments() {
        try {
            const response = await fetch('/api/clear', {
                method: 'POST'
            });
            
            const result = await response.json();
            
            if (result.success) {
                this.loadDocuments();
                this.addSystemMessage('🧹 All PDFs have been cleared');
            }
        } catch (error) {
            console.error('Error clearing documents:', error);
        }
    }
    
    addSystemMessage(text) {
        const messageDiv = document.createElement('div');
        messageDiv.className = 'message system-message';
        messageDiv.innerHTML = `
            <div class="avatar">
                <i class="fas fa-info-circle"></i>
            </div>
            <div class="message-content">
                <p>${text}</p>
            </div>
        `;
        this.chatMessages.appendChild(messageDiv);
        this.scrollToBottom();
    }
    
    async handleSubmit(e) {
        e.preventDefault();
        
        const message = this.userInput.value.trim();
        if (!message) return;
        
        // Add user message
        this.addMessage(message, 'user');
        this.userInput.value = '';
        this.autoResize();
        
        // Show typing indicator
        this.showTypingIndicator();
        this.setInputState(false);
        
        try {
            const response = await this.queryRAG(message);
            this.removeTypingIndicator();
            
            // Check if it's a "no response" answer
            if (response.answer.includes("No response")) {
                this.addNoResponseMessage(response.answer);
            } else {
                this.addRAGMessage(response.answer, response.sources);
            }
            
            // Save to history
            this.saveToHistory(message, response.answer);
            
        } catch (error) {
            this.removeTypingIndicator();
            this.addMessage('Error: ' + error.message, 'assistant');
            console.error('Error:', error);
        } finally {
            this.setInputState(true);
        }
    }
    
    async queryRAG(question) {
        const response = await fetch('/api/query', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ question })
        });
        
        if (!response.ok) {
            throw new Error('Failed to get response');
        }
        
        return await response.json();
    }
    
    addMessage(text, sender) {
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${sender}-message`;
        
        const avatar = document.createElement('div');
        avatar.className = 'avatar';
        avatar.innerHTML = sender === 'user' ? '<i class="fas fa-user"></i>' : '<i class="fas fa-robot"></i>';
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';
        
        const p = document.createElement('p');
        p.textContent = text;
        
        contentDiv.appendChild(p);
        messageDiv.appendChild(avatar);
        messageDiv.appendChild(contentDiv);
        
        this.chatMessages.appendChild(messageDiv);
        this.scrollToBottom();
    }
    
    addRAGMessage(text, sources) {
        const messageDiv = document.createElement('div');
        messageDiv.className = 'message assistant-message';
        
        const avatar = document.createElement('div');
        avatar.className = 'avatar';
        avatar.innerHTML = '<i class="fas fa-robot"></i>';
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';
        
        // Add main text
        const p = document.createElement('p');
        p.textContent = text;
        contentDiv.appendChild(p);
        
        // Add sources if available
        if (sources && sources.length > 0) {
            const sourcesDiv = document.createElement('div');
            sourcesDiv.className = 'sources';
            sourcesDiv.innerHTML = '<small>📚 Sources:</small><br>';
            
            sources.forEach(source => {
                const sourceTag = document.createElement('span');
                sourceTag.className = 'source-tag';
                sourceTag.textContent = `${source.filename} (chunk ${source.chunk_index + 1})`;
                sourcesDiv.appendChild(sourceTag);
            });
            
            contentDiv.appendChild(sourcesDiv);
        }
        
        messageDiv.appendChild(avatar);
        messageDiv.appendChild(contentDiv);
        
        this.chatMessages.appendChild(messageDiv);
        this.scrollToBottom();
    }
    
    addNoResponseMessage(text) {
        const messageDiv = document.createElement('div');
        messageDiv.className = 'message assistant-message';
        
        const avatar = document.createElement('div');
        avatar.className = 'avatar';
        avatar.innerHTML = '<i class="fas fa-robot"></i>';
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';
        
        const p = document.createElement('p');
        p.innerHTML = '❌ ' + text;
        p.style.color = '#ff6b6b';
        
        contentDiv.appendChild(p);
        messageDiv.appendChild(avatar);
        messageDiv.appendChild(contentDiv);
        
        this.chatMessages.appendChild(messageDiv);
        this.scrollToBottom();
    }
    
    showTypingIndicator() {
        const indicator = document.createElement('div');
        indicator.className = 'message assistant-message';
        indicator.id = 'typingIndicator';
        
        const avatar = document.createElement('div');
        avatar.className = 'avatar';
        avatar.innerHTML = '<i class="fas fa-robot"></i>';
        
        const indicatorDiv = document.createElement('div');
        indicatorDiv.className = 'typing-indicator';
        indicatorDiv.innerHTML = '<span></span><span></span><span></span>';
        
        indicator.appendChild(avatar);
        indicator.appendChild(indicatorDiv);
        
        this.chatMessages.appendChild(indicator);
        this.scrollToBottom();
    }
    
    removeTypingIndicator() {
        const indicator = document.getElementById('typingIndicator');
        if (indicator) {
            indicator.remove();
        }
    }
    
    autoResize() {
        this.userInput.style.height = 'auto';
        this.userInput.style.height = (this.userInput.scrollHeight) + 'px';
    }
    
    handleKeyDown(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            this.chatForm.dispatchEvent(new Event('submit'));
        }
    }
    
    scrollToBottom() {
        this.chatMessages.scrollTop = this.chatMessages.scrollHeight;
    }
    
    setInputState(enabled) {
        this.userInput.disabled = !enabled;
        this.sendButton.disabled = !enabled;
    }
    
    saveToHistory(userMessage, assistantMessage) {
        const chatEntry = {
            id: this.currentChatId,
            userMessage,
            assistantMessage,
            timestamp: new Date().toISOString()
        };
        
        this.chatHistory.push(chatEntry);
        
        if (this.chatHistory.length > 50) {
            this.chatHistory = this.chatHistory.slice(-50);
        }
        
        localStorage.setItem('chatHistory', JSON.stringify(this.chatHistory));
        this.updateChatHistoryUI();
    }
    
    loadChatHistory() {
        const saved = localStorage.getItem('chatHistory');
        if (saved) {
            try {
                this.chatHistory = JSON.parse(saved);
                this.updateChatHistoryUI();
            } catch (e) {
                console.error('Failed to load chat history', e);
                localStorage.removeItem('chatHistory');
            }
        }
    }
    
    updateChatHistoryUI() {
        const historyList = document.getElementById('chatHistoryList');
        historyList.innerHTML = '';
        
        if (this.chatHistory.length === 0) {
            const li = document.createElement('li');
            li.textContent = 'No chats yet';
            li.style.opacity = '0.7';
            li.style.cursor = 'default';
            historyList.appendChild(li);
            return;
        }
        
        const chatsBySession = {};
        this.chatHistory.forEach(chat => {
            if (!chatsBySession[chat.id]) {
                chatsBySession[chat.id] = [];
            }
            chatsBySession[chat.id].push(chat);
        });
        
        Object.keys(chatsBySession).slice(-5).reverse().forEach(sessionId => {
            const sessionChats = chatsBySession[sessionId];
            if (sessionChats.length > 0) {
                const firstMessage = sessionChats[0].userMessage;
                const li = document.createElement('li');
                li.textContent = firstMessage.substring(0, 30) + '...';
                li.addEventListener('click', () => this.loadChat(parseInt(sessionId)));
                historyList.appendChild(li);
            }
        });
    }
    
    loadChat(chatId) {
        this.chatMessages.innerHTML = '';
        
        const chatMessages = this.chatHistory.filter(chat => chat.id === chatId);
        chatMessages.forEach(chat => {
            this.addMessage(chat.userMessage, 'user');
            this.addMessage(chat.assistantMessage, 'assistant');
        });
        
        this.currentChatId = chatId;
    }
    
    startNewChat() {
        this.chatMessages.innerHTML = `
            <div class="message welcome-message">
                <div class="avatar">
                    <i class="fas fa-robot"></i>
                </div>
                <div class="message-content">
                    <p>📚 Hello! I'm your RAG-powered assistant.</p>
                    <p>Upload PDFs using the sidebar, then ask me questions. I'll only answer based on your documents!</p>
                </div>
            </div>
        `;
        this.currentChatId = Date.now();
        this.userInput.focus();
    }
}

// Initialize chatbot
document.addEventListener('DOMContentLoaded', () => {
    new RAGChatbot();
});