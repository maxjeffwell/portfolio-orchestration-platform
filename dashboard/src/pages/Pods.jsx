import { useEffect, useState } from 'react';
import {
  Box,
  Card,
  CardContent,
  Typography,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  IconButton,
  CircularProgress,
  Alert,
  Button,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import {
  Refresh as RefreshIcon,
  Delete as DeleteIcon,
} from '@mui/icons-material';
import podService from '../services/podService';
import socketService from '../services/socketService';
import { useAuth } from '../contexts/AuthContext';

export default function Pods() {
  const { readOnly } = useAuth();
  const [pods, setPods] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchPods = async () => {
    try {
      setLoading(true);
      const data = await podService.getAllPods();
      setPods(data);
      setError(null);
    } catch (err) {
      setError(err.message);
      console.error('Error fetching pods:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleRestartPod = async (podName) => {
    try {
      await podService.restartPod(podName);
      fetchPods();
    } catch (err) {
      console.error('Error restarting pod:', err);
      alert('Error restarting pod: ' + err.message);
    }
  };

  const handleDeletePod = async (podName, namespace) => {
    if (!window.confirm(`Are you sure you want to delete pod ${podName}?`)) {
      return;
    }
    try {
      await podService.deletePod(podName, namespace);
      fetchPods();
    } catch (err) {
      console.error('Error deleting pod:', err);
      alert('Error deleting pod: ' + err.message);
    }
  };

  useEffect(() => {
    fetchPods();

    socketService.connect();
    socketService.emit('subscribe:pods');

    const handlePodUpdate = (podData) => {
      console.log('Received pods:update', podData);
      // WebSocket sends simplified pod data, so we refetch for full details
      fetchPods();
    };

    socketService.on('pods:update', handlePodUpdate);

    return () => {
      socketService.off('pods:update', handlePodUpdate);
    };
  }, []);

  const getStatusColor = (phase) => {
    switch (phase?.toLowerCase()) {
      case 'running':
        return 'success';
      case 'pending':
        return 'warning';
      case 'failed':
        return 'error';
      case 'succeeded':
        return 'info';
      default:
        return 'default';
    }
  };

  if (loading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress />
      </Box>
    );
  }

  if (error) {
    return <Alert severity="error">Error loading pods: {error}</Alert>;
  }

  return (
    <Box>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={3} flexWrap="wrap" gap={2}>
        <Typography variant="h4" sx={{ fontSize: { xs: '1.5rem', sm: '2.125rem' } }}>Pods</Typography>
        <Button startIcon={<RefreshIcon />} onClick={fetchPods} variant="outlined" size="small">
          Refresh
        </Button>
      </Box>

      {/* Mobile Card View */}
      <Box sx={{ display: { xs: 'block', sm: 'none' } }}>
        {pods.map((pod) => (
          <Card key={pod.metadata?.uid} sx={{ mb: 1.5 }}>
            <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1 }}>
                <Box sx={{ minWidth: 0, flex: 1, mr: 1 }}>
                  <Typography
                    variant="subtitle2"
                    sx={{
                      fontWeight: 600,
                      fontSize: '0.85rem',
                      wordBreak: 'break-word',
                    }}
                  >
                    {pod.metadata?.name}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {pod.metadata?.namespace}
                  </Typography>
                </Box>
                <Chip
                  label={pod.status?.phase || 'Unknown'}
                  color={getStatusColor(pod.status?.phase)}
                  size="small"
                />
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Box sx={{ display: 'flex', gap: 2 }}>
                  <Typography variant="caption" color="text.secondary">
                    Restarts: {pod.status?.containerStatuses?.[0]?.restartCount || 0}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(pod.metadata?.creationTimestamp).toLocaleDateString()}
                  </Typography>
                </Box>
                <Box>
                  {!readOnly && (
                    <>
                      <IconButton
                        size="small"
                        onClick={() => handleRestartPod(pod.metadata?.name)}
                        title="Restart Pod"
                        sx={{ p: 0.75 }}
                      >
                        <RefreshIcon fontSize="small" />
                      </IconButton>
                      <IconButton
                        size="small"
                        onClick={() => handleDeletePod(pod.metadata?.name, pod.metadata?.namespace)}
                        title="Delete Pod"
                        color="error"
                        sx={{ p: 0.75 }}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </>
                  )}
                </Box>
              </Box>
            </CardContent>
          </Card>
        ))}
      </Box>

      {/* Desktop Table View */}
      <Card sx={{ display: { xs: 'none', sm: 'block' } }}>
        <CardContent sx={{ p: { xs: 1, sm: 2 } }}>
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell>Namespace</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Restarts</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Age</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {pods.map((pod) => (
                  <TableRow key={pod.metadata?.uid}>
                    <TableCell sx={{ fontSize: '0.875rem' }}>{pod.metadata?.name}</TableCell>
                    <TableCell>{pod.metadata?.namespace}</TableCell>
                    <TableCell>
                      <Chip
                        label={pod.status?.phase || 'Unknown'}
                        color={getStatusColor(pod.status?.phase)}
                        size="small"
                      />
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {pod.status?.containerStatuses?.[0]?.restartCount || 0}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {new Date(pod.metadata?.creationTimestamp).toLocaleDateString()}
                    </TableCell>
                    <TableCell align="right">
                      {!readOnly && (
                        <>
                          <IconButton
                            size="small"
                            onClick={() => handleRestartPod(pod.metadata?.name)}
                            title="Restart Pod"
                          >
                            <RefreshIcon />
                          </IconButton>
                          <IconButton
                            size="small"
                            onClick={() => handleDeletePod(pod.metadata?.name, pod.metadata?.namespace)}
                            title="Delete Pod"
                            color="error"
                          >
                            <DeleteIcon />
                          </IconButton>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>

    </Box>
  );
}
