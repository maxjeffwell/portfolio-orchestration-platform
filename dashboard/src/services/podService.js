import api from './api';

export const podService = {
  async getAllPods() {
    const response = await api.get('/pods/portfolio');
    return response.data.data;
  },

  async getPodDetails(name) {
    const response = await api.get(`/pods/${name}`);
    return response.data.data;
  },

  async restartPod(name) {
    const response = await api.post(`/pods/${name}/restart`);
    return response.data.data;
  },

  async deletePod(name, namespace = 'default') {
    const response = await api.delete(`/pods/${name}?namespace=${namespace}`);
    return response.data.data;
  },
};

export default podService;
